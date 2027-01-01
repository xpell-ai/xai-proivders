import assert from "node:assert/strict";
import test from "node:test";
import * as sdk from "../dist/index.js";

const model = "gemini-3.5-flash-lite";
const call = { _name: "item.read", _id: "c1", _arguments: {},
  _continuation_ref: "11111111-2222-4333-8444-555555555555" };
const signed = { thoughtSignature: "dGVzdA==", functionCall: { name: "item_read", id: "c1", args: {} } };
const text = _text => [{ _type: "text", _text }];
const history = [{_role:"user",_content:text("Read item.")}, {_role:"assistant", _content:[], _tool_calls:[call]},
  {_role:"tool", _tool_call_id:"c1", _content:text('{"value":7}')}];
const metadata = {promptTokenCount:100, candidatesTokenCount:2, totalTokenCount:102};
async function attempt(parts, options = {}, usageMetadata = metadata) {
  let counted;
  const provider = new sdk.GeminiProvider({ apiKey:"fixture", model, _bounded_text:{
    async _count_input(url, init) { counted = init.body; return 100; },
    async _transport(url, init) {
      assert.equal(init.body, counted);
      return Response.json({ modelVersion:model, candidates:[{finishReason:"STOP",content:{role:"model",parts}}], usageMetadata });
    }
  }});
  const input = { model, messages: history, max_tokens:64, ...options };
  sdk.bindBoundedGeminiConversation(input,[{_message_index:1, _parts:[signed]}]);
  await provider.countBoundedInput(input);
  const result = await provider.generate(input).then(value=>({value}),error=>({error}));
  return { ...result, input, wire:JSON.parse(counted) };
}
test("signed final declares nothing, disallows new calls and preserves the signed exchange",async()=>{
  const {wire,value}=await attempt([{text:"7"}]);
  assert.equal(value.text,"7");
  assert.deepEqual(wire.contents[1].parts,[signed]);
  assert.equal(wire.contents[2].parts[0].functionResponse.id,"c1");
  assert.equal(wire.tools,undefined);
  assert.deepEqual(wire.toolConfig,{functionCallingConfig:{mode:"NONE"}});
});
test("explicit next tool stays authorized and named",async()=>{
  const {wire,value}=await attempt([signed],{tools:[{_name:"item.read",_input_schema:{type:"object",properties:{}}}],tool_choice:{_name:"item.read"}});
  assert.deepEqual(wire.toolConfig.functionCallingConfig,{mode:"ANY",allowedFunctionNames:["item_read"]});
  assert.equal(value.tool_calls[0]._name,"item.read");
});
for (const [reason,fn] of [["function_name",{args:{}}],["function_arguments",{name:"item_read",args:[]}],
  ["function_undeclared",{name:"item_read",args:{value:"private-argument"}}]]) {
  test(reason+" rejects the whole reply, binding usage only to the actual input",async()=>{
    const {input,error,value}=await attempt([{text:"private-output"},{functionCall:fn}]);
    assert.equal(value,undefined);
    assert.equal(error.message,"E_XAI_TOOL_CALL_INVALID");
    assert.doesNotMatch(JSON.stringify(error),/private-|usageMetadata/);
    assert.equal(sdk.readBoundedGeminiRejection(error,{...input}),undefined);
    assert.equal(sdk.readBoundedGeminiRejection({...error},input),undefined);
    const evidence=sdk.readBoundedGeminiRejection(error,input);
    assert.equal(evidence.reason,reason);
    assert.deepEqual(evidence.metering.raw,metadata);
    assert.doesNotMatch(JSON.stringify(evidence),/private-/);
  });
}
test("missing usage never creates evidence of consumption",async()=>{
  const {input,error}=await attempt([{functionCall:{}}],{},null);
  assert.equal(sdk.readBoundedGeminiRejection(error,input).metering,undefined);
});
test("untrusted usage additions cannot leak through rejection evidence",async()=>{
  const {input,error}=await attempt([{functionCall:{}}],{},{...metadata,promptTokensDetails:[{modality:"TEXT",tokenCount:100,extra:"private-output"}]});
  assert.equal(sdk.readBoundedGeminiRejection(error,input).metering,undefined);
});
