package dev.aihub.ingestion;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.aihub.common.Tables.Entries;
import dev.aihub.common.Tables.LlmCalls;
import dev.aihub.common.Tables.Projects;
import dev.aihub.support.AbstractIntegrationTest;
import dev.aihub.support.FakeObjectStorageClient;
import dev.aihub.support.TestJwtSupport;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.jooq.JSONB;
import org.jooq.Record5;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.client.ResourceAccessException;

/** KAN-6: extraction wired into the KAN-5 ingest endpoint. */
class ReceiptExtractionIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private ProjectRepository projectRepository;

    @Autowired
    private FakeObjectStorageClient storage;

    // AC-1 / AC-9
    @Test
    void createEntryStoresTheValidatedExtractionWithExtractedStatus() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        testChatModel.respondWithJson(
                "{\"merchant\":\"SOHO\",\"purchased_at\":\"2026-02-01\",\"total\":30.75,\"currency\":\"CAD\"}");

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        String json = new String(body, StandardCharsets.UTF_8);
        assertThat((String) JsonPath.read(json, "$.validationStatus")).isEqualTo("extracted");
        assertThat((String) JsonPath.read(json, "$.payload.merchant")).isEqualTo("SOHO");
        assertThat(((Number) JsonPath.read(json, "$.payload.total")).doubleValue()).isEqualTo(30.75);
        assertThat((String) JsonPath.read(json, "$.payload.currency")).isEqualTo("CAD");
        assertThat((String) JsonPath.read(json, "$.payload.purchased_at")).isEqualTo("2026-02-01");
    }

    // AC-2: missing total fails Bean Validation - needs_review, raw response preserved, nothing
    // silently defaulted.
    @Test
    void missingTotalIsStoredAsNeedsReviewWithTheRawResponsePreserved() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        testChatModel.respondWithJson("{\"merchant\":\"SOHO\",\"purchased_at\":\"2026-02-01\",\"currency\":\"CAD\"}");

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        String json = new String(body, StandardCharsets.UTF_8);
        assertThat((String) JsonPath.read(json, "$.validationStatus")).isEqualTo("needs_review");

        UUID entryId = singleEntryId(projectId);
        String rawExtraction = dsl.select(Entries.RAW_EXTRACTION)
                .from(Entries.TABLE)
                .where(Entries.ID.eq(entryId))
                .fetchOne(record -> record.get(Entries.RAW_EXTRACTION).data());
        assertThat(rawExtraction).contains("SOHO");
    }

    // QA regression (edge hunt): ReceiptExtractionService.rawExtractionFrom has a documented
    // "genuinely unparseable text (e.g. the model answered in prose)" fallback branch that no
    // existing test exercises - every AC-2 test so far sends valid-JSON-but-invalid-schema
    // responses (missing/negative total), which only reaches the readTree-succeeds half of that
    // method. A model answering in prose (refusal, apology, markdown-fenced JSON the converter
    // doesn't strip, etc.) is a real failure mode for a vision model and must not crash the
    // request or silently drop the response - it must still land needs_review with the raw text
    // preserved and exactly one llm_calls row, same as any other AC-2 case.
    @Test
    void nonJsonModelResponseIsPreservedAsRawTextAndStoredAsNeedsReview() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        testChatModel.respondWithJson("I'm sorry, I can't make out the text on this receipt clearly.");

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        String json = new String(body, StandardCharsets.UTF_8);
        assertThat((String) JsonPath.read(json, "$.validationStatus")).isEqualTo("needs_review");

        UUID entryId = singleEntryId(projectId);
        String rawExtraction = dsl.select(Entries.RAW_EXTRACTION)
                .from(Entries.TABLE)
                .where(Entries.ID.eq(entryId))
                .fetchOne(record -> record.get(Entries.RAW_EXTRACTION).data());
        assertThat(rawExtraction).contains("can't make out");

        assertThat(dsl.fetchCount(LlmCalls.TABLE, LlmCalls.ENTRY_ID.eq(entryId))).isEqualTo(1);
        String outcome = dsl.select(LlmCalls.VALIDATION_OUTCOME)
                .from(LlmCalls.TABLE)
                .where(LlmCalls.ENTRY_ID.eq(entryId))
                .fetchOne(LlmCalls.VALIDATION_OUTCOME);
        assertThat(outcome).isEqualTo("validation_failed");
    }

    // AC-2 (negative amount half) + AC-3: exactly one llm_calls row is written, success or not.
    @Test
    void negativeTotalIsStoredAsNeedsReviewAndExactlyOneLlmCallIsLogged() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        testChatModel.respondWithJson(
                "{\"merchant\":\"SOHO\",\"purchased_at\":\"2026-02-01\",\"total\":-5.00,\"currency\":\"CAD\"}");

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        assertThat((String) JsonPath.read(new String(body, StandardCharsets.UTF_8), "$.validationStatus"))
                .isEqualTo("needs_review");

        UUID entryId = singleEntryId(projectId);
        assertThat(dsl.fetchCount(LlmCalls.TABLE, LlmCalls.ENTRY_ID.eq(entryId))).isEqualTo(1);
        String outcome = dsl.select(LlmCalls.VALIDATION_OUTCOME)
                .from(LlmCalls.TABLE)
                .where(LlmCalls.ENTRY_ID.eq(entryId))
                .fetchOne(LlmCalls.VALIDATION_OUTCOME);
        assertThat(outcome).isEqualTo("validation_failed");
    }

    // AC-3 (success half) + AC-4: a clean extraction logs exactly one llm_calls row, with token
    // counts and a prompt_version/model matching what V4's seed and PromptLoader actually use.
    @Test
    void aSuccessfulExtractionLogsExactlyOneLlmCallWithTokenCountsAndPromptVersion() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        assertThat((String) JsonPath.read(new String(body, StandardCharsets.UTF_8), "$.validationStatus"))
                .isEqualTo("extracted");

        UUID entryId = singleEntryId(projectId);
        assertThat(dsl.fetchCount(LlmCalls.TABLE, LlmCalls.ENTRY_ID.eq(entryId))).isEqualTo(1);
        Record5<String, Integer, Integer, String, String> row = dsl.select(
                        LlmCalls.VALIDATION_OUTCOME, LlmCalls.INPUT_TOKENS, LlmCalls.OUTPUT_TOKENS,
                        LlmCalls.PROMPT_VERSION, LlmCalls.MODEL)
                .from(LlmCalls.TABLE)
                .where(LlmCalls.ENTRY_ID.eq(entryId))
                .fetchOne();
        assertThat(row.value1()).isEqualTo("success");
        assertThat(row.value2()).isEqualTo(100);
        assertThat(row.value3()).isEqualTo(20);
        assertThat(row.value4()).isEqualTo("receipt_extraction/v1");
        assertThat(row.value5()).isEqualTo("vision-cheap");
    }

    // AC-3 (review finding): a call that fails once, then succeeds on retry, logs an "error" row
    // for the failed attempt AND a "success" row for the one that resolved - distinct from both
    // the all-fail and never-fails cases, which could each pass without proving this.
    @Test
    void aRetriedThenSuccessfulCallLogsBothTheFailedAttemptAndTheFinalSuccess() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        testChatModel.failFirstCallsThenSucceed(1, new ResourceAccessException("simulated transient failure"));

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        assertThat((String) JsonPath.read(new String(body, StandardCharsets.UTF_8), "$.validationStatus"))
                .isEqualTo("extracted");

        // Unordered on purpose (review finding, round 4): both rows are written inside the same
        // DB transaction, so created_at (the transaction timestamp) is identical for both -
        // asserting a row ORDER on it would be undefined, not just flaky. The two outcomes
        // existing at all, regardless of order, is what this test is actually proving.
        UUID entryId = singleEntryId(projectId);
        List<String> outcomes = dsl.select(LlmCalls.VALIDATION_OUTCOME)
                .from(LlmCalls.TABLE)
                .where(LlmCalls.ENTRY_ID.eq(entryId))
                .fetch(LlmCalls.VALIDATION_OUTCOME);
        assertThat(outcomes).containsExactlyInAnyOrder("error", "success");
    }

    // QA regression (edge hunt): round 2 of PR #16's review found that an R2 fetch failure
    // (ReceiptExtractionService.buildPrompt reading the photo bytes before the model is ever
    // called) used to roll back the whole capture inside EntryService#createEntry's transaction
    // - losing the entry entirely, not just the extraction. Round 3 claims this is fixed by
    // extract()'s outer catch, but every test that actually posts an entry only ever fails at the
    // model-call step (AC-8) or validation step (AC-2) - none fails at the R2-fetch step, which is
    // the exact point the original bug lived. This proves the fix at the one point it matters:
    // the HTTP response still succeeds, the entry still exists as needs_review (not rolled back),
    // and - since the failure happens before any provider call is even attempted - no llm_calls
    // row is written for it (nothing to attribute: the model was never reached).
    @Test
    void r2FetchFailureDuringExtractionDoesNotRollBackTheCaptureAndStoresNeedsReview() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        storage.failGetObjectWith(new RuntimeException("simulated R2 GET failure"));

        try {
            byte[] body = postEntry(userId, projectId, mediaRef, 201);
            String json = new String(body, StandardCharsets.UTF_8);
            assertThat((String) JsonPath.read(json, "$.validationStatus")).isEqualTo("needs_review");

            assertThat(dsl.fetchCount(Entries.TABLE, Entries.PROJECT_ID.eq(projectId))).isEqualTo(1);
            UUID entryId = singleEntryId(projectId);
            assertThat(dsl.fetchCount(LlmCalls.TABLE, LlmCalls.ENTRY_ID.eq(entryId))).isEqualTo(0);
        } finally {
            storage.clearFailures();
        }
    }

    // AC-8: the provider call fails outright (after retries) - needs_review, no raw response to
    // preserve, failure still recorded in llm_calls, and the user still sees the entry rather
    // than losing the capture.
    @Test
    void aFailedModelCallIsStoredAsNeedsReviewWithNoRawExtraction() {
        String userId = uniqueUserId();
        UUID projectId = provisionProject(userId);
        String mediaRef = issueUploadUrl(userId);
        storage.putObject(mediaRef, "image/jpeg", 1024);
        testChatModel.failAllCallsWith(new ResourceAccessException("simulated provider timeout"));

        byte[] body = postEntry(userId, projectId, mediaRef, 201);
        String json = new String(body, StandardCharsets.UTF_8);
        assertThat((String) JsonPath.read(json, "$.validationStatus")).isEqualTo("needs_review");
        assertThat((Object) JsonPath.read(json, "$.payload")).asInstanceOf(
                        org.assertj.core.api.InstanceOfAssertFactories.MAP)
                .isEmpty();

        UUID entryId = singleEntryId(projectId);
        JSONB rawExtraction = dsl.select(Entries.RAW_EXTRACTION)
                .from(Entries.TABLE)
                .where(Entries.ID.eq(entryId))
                .fetchOne(Entries.RAW_EXTRACTION);
        assertThat(rawExtraction).isNull();
        // AC-3 (review finding): @Retryable(maxRetries = 2) makes up to 3 real provider calls -
        // every one of them is billed and every one gets its own llm_calls row, not just the
        // final exhausted attempt.
        List<String> outcomes = dsl.select(LlmCalls.VALIDATION_OUTCOME)
                .from(LlmCalls.TABLE)
                .where(LlmCalls.ENTRY_ID.eq(entryId))
                .fetch(LlmCalls.VALIDATION_OUTCOME);
        assertThat(outcomes).hasSize(3).allMatch("error"::equals);
    }

    private byte[] postEntry(String userId, UUID projectId, String mediaRef, int expectedStatus) {
        return restTestClient.post().uri("/projects/{id}/entries", projectId)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + TestJwtSupport.validToken(userId))
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"mediaRef\":\"" + mediaRef + "\",\"idempotencyKey\":\"" + UUID.randomUUID() + "\"}")
                .exchange()
                .expectStatus().isEqualTo(expectedStatus)
                .expectBody()
                .returnResult()
                .getResponseBody();
    }

    private UUID singleEntryId(UUID projectId) {
        return dsl.select(Entries.ID)
                .from(Entries.TABLE)
                .where(Entries.PROJECT_ID.eq(projectId))
                .fetchOne(Entries.ID);
    }

    private String issueUploadUrl(String userId) {
        byte[] body = restTestClient.post().uri("/media/upload-url")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + TestJwtSupport.validToken(userId))
                .exchange()
                .expectStatus().isOk()
                .expectBody()
                .returnResult()
                .getResponseBody();
        return JsonPath.read(new String(body, StandardCharsets.UTF_8), "$.mediaRef");
    }

    private UUID provisionProject(String userId) {
        projectRepository.ensureReceiptsProject(userId);
        return dsl.select(Projects.ID)
                .from(Projects.TABLE)
                .where(Projects.USER_ID.eq(userId))
                .fetchOne(Projects.ID);
    }
}
