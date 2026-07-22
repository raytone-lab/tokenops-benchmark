import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const manifest = {
  schema_version: '0.1',
  name: 'Raytone Token Routing Baseline',
  endpoint: '/v1/chat/completions',
  request_defaults: { temperature: 0, stream: false },
  cases: [
    {
      id: 'structured-extraction-001',
      category: 'structured-output',
      prompt: 'Return only JSON with keys language and confidence for this sentence: The deployment completed successfully.',
      max_tokens: 80,
    },
    {
      id: 'code-repair-001',
      category: 'coding',
      prompt: 'Fix this JavaScript function and return only the corrected function: function sum(xs) { return xs.reduce((a, b) => a + b); }',
      max_tokens: 120,
    },
    {
      id: 'instruction-following-001',
      category: 'instruction-following',
      prompt: 'Explain idempotency in exactly two bullet points. Each bullet must contain fewer than twelve words.',
      max_tokens: 100,
    },
  ],
};

const apiKey = process.env.RAYTONE_API_KEY;
const baseUrl = (process.env.RAYTONE_BASE_URL || 'https://api.raytone.ai/v1').replace(/\/+$/, '');
const models = (process.env.RAYTONE_MODELS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

if (!apiKey) throw new Error('RAYTONE_API_KEY is required');
if (models.length === 0) throw new Error('RAYTONE_MODELS must contain at least one current model identifier');

const runId = randomUUID();
const startedAt = new Date().toISOString();
const results = [];

for (const model of models) {
  for (const testCase of manifest.cases) {
    const started = performance.now();
    let status = 0;
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: testCase.prompt }],
          max_tokens: testCase.max_tokens,
          ...manifest.request_defaults,
        }),
      });
      status = response.status;
      const payload = await response.json().catch(() => ({}));
      const output = payload?.choices?.[0]?.message?.content || '';
      results.push({
        run_id: runId,
        case_id: testCase.id,
        model: payload?.model || model,
        http_status: status,
        latency_ms: Math.round(performance.now() - started),
        usage: payload?.usage || null,
        output_sha256: output ? createHash('sha256').update(output).digest('hex') : null,
        error: response.ok ? null : payload?.error?.code || payload?.error?.message || 'request_failed',
      });
    } catch (error) {
      results.push({
        run_id: runId,
        case_id: testCase.id,
        model,
        http_status: status,
        latency_ms: Math.round(performance.now() - started),
        usage: null,
        output_sha256: null,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

const artifact = {
  benchmark: manifest.name,
  schema_version: manifest.schema_version,
  run_id: runId,
  started_at: startedAt,
  completed_at: new Date().toISOString(),
  base_url: baseUrl,
  results,
};
const filename = `raytone-benchmark-${runId}.json`;
await writeFile(filename, `${JSON.stringify(artifact, null, 2)}\n`);
console.log(JSON.stringify({
  artifact: filename,
  cases: results.length,
  failures: results.filter((item) => item.error).length,
}));

if (results.some((item) => item.error)) process.exitCode = 1;
