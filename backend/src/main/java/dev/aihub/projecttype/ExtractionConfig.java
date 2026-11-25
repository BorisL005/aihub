package dev.aihub.projecttype;

/**
 * The columns {@link ProjectTypeRepository} reads to run extraction for one project: the JSON
 * Schema text (AC-1 - read here so it is genuinely loaded from the {@code project_types} row,
 * not only mirrored by hand into {@link dev.aihub.ingestion.ReceiptPayload}'s Bean Validation
 * annotations, which remain v1's actual validation mechanism - see that record's javadoc), the
 * prompt identifier ({@link dev.aihub.llm.PromptLoader} resolves it to a resource), and the
 * logical model name ({@link dev.aihub.llm.ModelRegistry} resolves it to a concrete call).
 */
public record ExtractionConfig(String schema, String extractionPrompt, String extractionModel) {
}
