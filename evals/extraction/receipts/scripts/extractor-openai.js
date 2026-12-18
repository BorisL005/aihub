// Real extractor (KAN-6): calls the same provider/model the backend uses
// (dev.aihub.llm.ModelRegistry resolves "vision-cheap" to this same model id
// by default - see backend/src/main/resources/application.yml) and the same
// versioned v1.st prompt file, directly over HTTP, independent of the Java
// service - so the eval measures the prompt+model pairing rather than
// round-tripping through a running backend. The two paths' rendered system
// prompts are not byte-identical (see the note by RECEIPT_SCHEMA below: the
// Java side's {format} slot additionally carries Spring AI's own
// BeanOutputConverter guidance), but neither carries a hand-written prompt
// literal outside v1.st. `wired` is true only when OPENAI_API_KEY is actually
// present -
// unwired falls back to run-eval.js's existing "not evaluated" path rather
// than throwing, but see the note in README/PR: an unwired gate still FAILS
// AC-7's threshold check (0% is not a passing accuracy), it just fails with
// a clear "no extractor" reason instead of a crash.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_MODEL = 'gpt-6.1-terra';
const OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions';
// Mirrors backend/src/main/resources/prompts/receipt_extraction/v1.st exactly - this script reads
// that same file rather than duplicating the prompt text (spring-conventions: no prompt text as
// a string literal anywhere in the codebase; this is the identical rule applied on the JS side).
const PROMPT_PATH = path.join(
  __dirname, '..', '..', '..', '..', 'backend', 'src', 'main', 'resources', 'prompts',
  'receipt_extraction', 'v1.st'
);
// Review finding (AC-4), round 2: the previous version of this file hand-wrote the field
// contract as prose, duplicating backend/src/main/java/dev/aihub/ingestion/ReceiptPayload.java
// by hand with no check that the two stayed in sync. Round-2's fix replaced the prose with a
// schema dump, but still wrapped it in a hand-written instructional sentence - still a prompt
// literal (round 3 finding). The instructional sentence now lives in v1.st itself (the single
// versioned prompt, shared by both sides); {format} here is ONLY the JSON Schema data, mirrored
// from project_types via receipt-schema.json (kept byte-identical to the migration by
// __tests__/receipt-schema-sync.test.js) - no English text of any kind originates in this file.
// This does mean the two sides' {format} content differs in SHAPE, not just data source: the
// Java path's BeanOutputConverter generates its own additional format guidance from the
// ReceiptPayload record via reflection (Spring AI library code, not a literal in this
// codebase), so the two paths are not byte-identical prompts, even though neither one carries
// a hand-written instruction outside v1.st.
const RECEIPT_SCHEMA = require('./receipt-schema.json');

function loadSystemPrompt() {
  const template = fs.readFileSync(PROMPT_PATH, 'utf8');
  return template.replace('{format}', JSON.stringify(RECEIPT_SCHEMA, null, 2));
}

function mimeTypeFor(imagePath) {
  const ext = path.extname(imagePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  return 'image/jpeg';
}

// The model is asked for bare JSON but models occasionally wrap it in a fenced code block
// regardless of instruction - stripping a fence here is more robust than tightening the prompt
// further and still failing on the rare non-compliant response.
function stripCodeFence(text) {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : trimmed;
}

const wired = Boolean(process.env.OPENAI_API_KEY);

async function extract(imagePath) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    // run-eval.js never calls extract() when !wired, but guard anyway rather than sending an
    // unauthenticated request if something changes that contract later.
    throw new Error('OPENAI_API_KEY is not set');
  }
  const model = process.env.OPENAI_VISION_MODEL || DEFAULT_MODEL;
  const imageBase64 = fs.readFileSync(imagePath).toString('base64');
  const mimeType = mimeTypeFor(imagePath);

  const response = await fetch(OPENAI_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: loadSystemPrompt() },
        {
          // No separate user-turn instruction text (review finding, AC-4, symmetric with the
          // Java side's ReceiptExtractionService): the system prompt already states the task in
          // full - a second hand-written literal here would duplicate it.
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI API error ${response.status}: ${body}`);
  }

  const payload = await response.json();
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new TypeError('OpenAI response had no message content');
  }

  const entry = JSON.parse(stripCodeFence(content));
  return [entry];
}

module.exports = { wired, extract, loadSystemPrompt, stripCodeFence, mimeTypeFor };
