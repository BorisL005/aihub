package dev.aihub.ingestion;

import dev.aihub.llm.LlmCallRepository;
import dev.aihub.llm.ModelRegistry;
import dev.aihub.llm.PromptLoader;
import dev.aihub.projecttype.ExtractionConfig;
import dev.aihub.projecttype.ProjectTypeRepository;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.messages.SystemMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.metadata.Usage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.chat.prompt.PromptTemplate;
import org.springframework.ai.content.Media;
import org.springframework.ai.converter.BeanOutputConverter;
import org.springframework.stereotype.Service;
import org.springframework.util.MimeTypeUtils;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Runs the extraction step of ARCHITECTURE.md's ingestion pipeline for one {@code receipts}
 * entry: load the project's prompt/model from {@code project_types} (AC-1), call the model on
 * the captured photo, validate the result (AC-2), and log the outcome to {@code llm_calls}
 * (AC-3 - every attempt {@link ModelRegistry} retries past is logged there as it happens; this
 * class logs only the attempt that actually resolves the extraction) before updating the entry.
 * Called synchronously from {@link EntryService#createEntry} on the ingest request's own virtual
 * thread (ARCHITECTURE.md §1/§2 - no queue, no async hop).
 */
@Service
public class ReceiptExtractionService {

    private static final Logger log = LoggerFactory.getLogger(ReceiptExtractionService.class);

    private static final String OUTCOME_SUCCESS = "success";
    private static final String OUTCOME_VALIDATION_FAILED = "validation_failed";

    private final ProjectTypeRepository projectTypeRepository;
    private final PromptLoader promptLoader;
    private final ModelRegistry modelRegistry;
    private final ObjectStorageClient objectStorageClient;
    private final LlmCallRepository llmCallRepository;
    private final EntryRepository entryRepository;
    private final Validator validator;
    private final JsonMapper jsonMapper;

    public ReceiptExtractionService(
            ProjectTypeRepository projectTypeRepository,
            PromptLoader promptLoader,
            ModelRegistry modelRegistry,
            ObjectStorageClient objectStorageClient,
            LlmCallRepository llmCallRepository,
            EntryRepository entryRepository,
            Validator validator,
            JsonMapper jsonMapper) {
        this.projectTypeRepository = projectTypeRepository;
        this.promptLoader = promptLoader;
        this.modelRegistry = modelRegistry;
        this.objectStorageClient = objectStorageClient;
        this.llmCallRepository = llmCallRepository;
        this.entryRepository = entryRepository;
        this.validator = validator;
        this.jsonMapper = jsonMapper;
    }

    /**
     * Extracts {@code entryId}'s receipt photo (stored at {@code mediaRef}) and writes the
     * outcome onto the entry. Never throws back to the caller: every failure - AC-2's validation
     * failure, AC-8's call failure, and (review finding) any other unexpected failure reading
     * config/R2/the prompt resource or serializing the result - ends in a {@code needs_review}
     * entry, not an exception. {@link EntryService#createEntry} depends on this inside its own
     * transaction; a bad extraction must never cost the capture itself.
     */
    public void extract(UUID projectId, String userId, UUID entryId, String mediaRef, String contentType) {
        try {
            doExtract(projectId, userId, entryId, mediaRef, contentType);
        } catch (RuntimeException unexpected) {
            // Nothing below this point is allowed to throw past here (see javadoc): a failure
            // reading the project's config/prompt resource or serializing the outcome is not an
            // AC-2 validation failure (no model response exists to preserve, so no `llm_calls`
            // row to attribute it to either - LlmCallRepository needs the project's logical
            // model name, which is exactly what may have failed to load) and not AC-8's call
            // failure, but it must land the entry in the same safe place either way. Review
            // finding: this used to discard `unexpected` with no trace anywhere - `llm_calls` is
            // ARCHITECTURE.md's whole v1 observability surface and this path never writes to it
            // by construction, so logging here is the only record this failure class leaves.
            log.error("extraction failed unexpectedly for entry {}", entryId, unexpected);
            entryRepository.markNeedsReview(entryId, userId, null);
        }
    }

    private void doExtract(UUID projectId, String userId, UUID entryId, String mediaRef, String contentType) {
        ExtractionConfig config = projectTypeRepository
                .findExtractionConfig(projectId, userId)
                .orElseThrow(() -> new IllegalStateException("no extraction config for project " + projectId));

        BeanOutputConverter<ReceiptPayload> converter = new BeanOutputConverter<>(ReceiptPayload.class, jsonMapper);
        Prompt prompt = buildPrompt(config.extractionPrompt(), contentType, mediaRef, converter);

        Instant start = Instant.now();
        ChatResponse response;
        try {
            // Every attempt this makes, including ones @Retryable retries past, is logged by
            // ModelRegistry itself as it happens (AC-3, review finding) - nothing more to log
            // here for a call that never produced a response at all. `start` survives into the
            // success/validation-failed logging below: it still measures the one attempt that
            // actually returned, since a retried earlier attempt's own latency was already
            // logged (and timed) independently by ModelRegistry before this method ever saw it.
            response = modelRegistry.call(config.extractionModel(), prompt, entryId, config.extractionPrompt());
        } catch (RuntimeException callFailure) {
            // AC-8: the provider call itself failed (timeout, error, retries exhausted) - no
            // model response exists to preserve. Every individual attempt already has its own
            // llm_calls row (ModelRegistry, above) with a latency and an outcome; this log line
            // is the only place the actual exception detail/stack trace survives anywhere,
            // consistent with the outer catch below doing the same for its failure class
            // (review finding, round 4).
            log.warn("outbound model call failed for entry {} after retries", entryId, callFailure);
            entryRepository.markNeedsReview(entryId, userId, null);
            return;
        }

        Usage usage = response.getMetadata().getUsage();
        Integer promptTokens = usage == null ? null : usage.getPromptTokens();
        Integer completionTokens = usage == null ? null : usage.getCompletionTokens();
        String content = response.getResult().getOutput().getText();

        ReceiptPayload payload;
        try {
            payload = converter.convert(content);
            Set<ConstraintViolation<ReceiptPayload>> violations = validator.validate(payload);
            if (!violations.isEmpty()) {
                throw new IllegalArgumentException("extraction failed validation: " + violations);
            }
        } catch (RuntimeException invalid) {
            // AC-2: a result that fails Bean Validation or the receipts schema - the raw
            // response is preserved, never silently repaired or dropped.
            record(entryId, config, promptTokens, completionTokens, start, OUTCOME_VALIDATION_FAILED);
            entryRepository.markNeedsReview(
                    entryId, userId, jsonMapper.writeValueAsString(rawExtractionFrom(content)));
            return;
        }

        record(entryId, config, promptTokens, completionTokens, start, OUTCOME_SUCCESS);
        entryRepository.markExtracted(entryId, userId, jsonMapper.writeValueAsString(payload));
    }

    private Prompt buildPrompt(
            String promptVersion, String contentType, String mediaRef, BeanOutputConverter<ReceiptPayload> converter) {
        String promptText = promptLoader.loadText(promptVersion);
        String systemText =
                new PromptTemplate(promptText).render(Map.of("format", converter.getFormat()));
        byte[] imageBytes = objectStorageClient.getObject(mediaRef);
        Media photo = Media.builder()
                .mimeType(MimeTypeUtils.parseMimeType(contentType))
                .data(imageBytes)
                .build();
        // No separate user-turn instruction text (review finding, AC-4): the system prompt
        // (v1.st) already states the task in full ("You are extracting structured data from a
        // photograph..."); a second hand-written literal here would duplicate it.
        // UserMessage.Builder requires non-null text (throws otherwise) - "" satisfies that
        // without reintroducing a prompt-ish literal.
        UserMessage userMessage = UserMessage.builder().text("").media(List.of(photo)).build();
        return new Prompt(List.of(new SystemMessage(systemText), userMessage));
    }

    private void record(
            UUID entryId,
            ExtractionConfig config,
            Integer promptTokens,
            Integer completionTokens,
            Instant start,
            String validationOutcome) {
        long latencyMs = Duration.between(start, Instant.now()).toMillis();
        llmCallRepository.record(
                entryId, config.extractionPrompt(), config.extractionModel(), promptTokens, completionTokens,
                latencyMs, validationOutcome);
    }

    /**
     * Best-effort structured form of a response that failed validation: usually still valid
     * JSON (a bad field value, not bad syntax), so {@code readTree} captures it as-is; genuinely
     * unparseable text (e.g. the model answered in prose) is wrapped rather than discarded.
     */
    private JsonNode rawExtractionFrom(String content) {
        try {
            return jsonMapper.readTree(content);
        } catch (RuntimeException notJson) {
            return jsonMapper.valueToTree(Map.of("raw_text", content));
        }
    }
}
