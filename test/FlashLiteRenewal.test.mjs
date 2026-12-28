import test from "node:test";
import assert from "node:assert/strict";
import { GeminiProvider, OpenAIProvider, prepareBoundedText, bindBoundedGeminiConversation } from "../dist/index.js";

test("dispatch v2 renews only Flash-Lite and preserves the entire v1 proof", t => {
  const cutoff = Date.parse("2027-01-01T00:00:00Z");
  const model = "gemini-3.5-flash-lite";
  const config = { apiKey: "fixture", _bounded_text: { _transport: () => assert.fail("unexpected request") } };
  const gemini = new GeminiProvider(config);
  const openai = new OpenAIProvider(config);
  const input = { model, prompt: "fixture", max_tokens: 1024,
    messages: [{ _role: "user", _content: [{ _type: "text", _text: "fixture" }] }] };
  bindBoundedGeminiConversation(input, []);
  const clock = t.mock.method(Date, "now", () => cutoff - 1);
  const notices = [];
  t.mock.method(process, "emitWarning", (msg, options) => {
    if (options?.code === "XAI_GEMINI_CONTRACT_REVIEW") notices.push(msg);
  });
  for (const at of [cutoff - 1, cutoff, cutoff + 1, Date.parse("2027-01-27T00:00Z"), Date.parse("2028-01-01T00:00Z")]) {
    clock.mock.mockImplementation(() => at);
    assert.deepEqual(prepareBoundedText(gemini, input), {
      _provider: "gemini", _model: model, _wire_model: model, _input_tokens: 1048576,
      _model_output_tokens: 65536, _input_usd_per_1m: 0.3, _output_usd_per_1m: 2.5,
      _endpoint: "https://generativelanguage.googleapis.com/v1beta",
      _expires_at: "2027-01-01T00:00:00.000Z", _contract: "documented-text-context-v1"
    });
    for (const old of ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro", "gpt-4o-mini", "gpt-5-mini"]) {
      assert.throws(() => prepareBoundedText(old.startsWith("gpt") ? openai : gemini,
        { model: old, prompt: "fixture", max_tokens: 128 }), { _classification: "contract_expired" });
    }
  }
  assert.equal(notices.length, 2);
  assert.match(notices[0], /dispatch-v2.*review upcoming/);
  assert.match(notices[1], /dispatch-v2.*review due/);
});
