package langchaingo

import (
	"encoding/json"
	"testing"

	domainmodel "myai/core/domain/model"
)

func TestResolveReasoningBodyPatchOpenAIAndCustomMapping(t *testing.T) {
	if patch := resolveReasoningBodyPatch(domainmodel.ProtocolOpenAIChatCompletions, domainmodel.ModelCapabilities{}, ""); patch != nil {
		t.Fatalf("expected nil patch for empty level, got %#v", patch)
	}
	if patch := resolveReasoningBodyPatch(domainmodel.ProtocolOpenAIChatCompletions, domainmodel.ModelCapabilities{}, "off"); patch != nil {
		t.Fatalf("expected nil patch for OpenAI off level, got %#v", patch)
	}
	patch := resolveReasoningBodyPatch(domainmodel.ProtocolOpenAIChatCompletions, domainmodel.ModelCapabilities{}, "high")
	if patch["reasoning_effort"] != "high" {
		t.Fatalf("expected reasoning_effort=high, got %#v", patch)
	}

	custom := domainmodel.ModelCapabilities{
		ReasoningParameterMapping: `{"high":{"reasoning":{"effort":"very_high"}}}`,
	}
	customPatch := resolveReasoningBodyPatch(domainmodel.ProtocolOpenAIChatCompletions, custom, "HIGH")
	reasoning, ok := customPatch["reasoning"].(map[string]any)
	if !ok || reasoning["effort"] != "very_high" {
		t.Fatalf("expected custom mapping override, got %#v", customPatch)
	}
}

func TestApplyReasoningJSONPatchAnthropicInvariants(t *testing.T) {
	payload := map[string]json.RawMessage{
		"max_tokens":  json.RawMessage(`4096`),
		"temperature": json.RawMessage(`0.7`),
		"top_p":       json.RawMessage(`0.9`),
	}
	patch := resolveReasoningBodyPatch(domainmodel.ProtocolAnthropicMessages, domainmodel.ModelCapabilities{}, "medium")
	if !applyReasoningJSONPatch(payload, patch, domainmodel.ProtocolAnthropicMessages) {
		t.Fatal("expected patch to be applied")
	}
	if _, exists := payload["temperature"]; exists {
		t.Fatal("expected temperature to be removed for Anthropic enabled thinking")
	}
	if _, exists := payload["top_p"]; exists {
		t.Fatal("expected top_p to be removed for Anthropic enabled thinking")
	}
	var maxTokens int
	if err := json.Unmarshal(payload["max_tokens"], &maxTokens); err != nil || maxTokens <= 8192 {
		t.Fatalf("expected max_tokens bumped above budget 8192, got %s (err=%v)", payload["max_tokens"], err)
	}

	offPatch := resolveReasoningBodyPatch(domainmodel.ProtocolAnthropicMessages, domainmodel.ModelCapabilities{}, "off")
	offPayload := map[string]json.RawMessage{}
	applyReasoningJSONPatch(offPayload, offPatch, domainmodel.ProtocolAnthropicMessages)
	var thinking struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(offPayload["thinking"], &thinking); err != nil || thinking.Type != "disabled" {
		t.Fatalf("expected thinking.type=disabled, got %s (err=%v)", offPayload["thinking"], err)
	}
}

func TestApplyReasoningJSONPatchGeminiMergePreservesSiblings(t *testing.T) {
	payload := map[string]json.RawMessage{
		"generationConfig": json.RawMessage(`{"maxOutputTokens":2048,"temperature":0.5}`),
	}
	patch := resolveReasoningBodyPatch(domainmodel.ProtocolGoogleGenerativeAI, domainmodel.ModelCapabilities{}, "low")
	if !applyReasoningJSONPatch(payload, patch, domainmodel.ProtocolGoogleGenerativeAI) {
		t.Fatal("expected Gemini patch to be applied")
	}
	var genConfig map[string]any
	if err := json.Unmarshal(payload["generationConfig"], &genConfig); err != nil {
		t.Fatalf("unmarshal generationConfig failed: %v", err)
	}
	if genConfig["maxOutputTokens"] != float64(2048) {
		t.Fatalf("expected maxOutputTokens preserved, got %#v", genConfig)
	}
	thinkingCfg, ok := genConfig["thinkingConfig"].(map[string]any)
	if !ok || thinkingCfg["thinkingBudget"] != float64(2048) {
		t.Fatalf("expected thinkingBudget=2048, got %#v", genConfig)
	}
}

func TestResolveReasoningBodyPatchOllama(t *testing.T) {
	if p := resolveReasoningBodyPatch(domainmodel.ProtocolOllamaChat, domainmodel.ModelCapabilities{}, "high"); p["think"] != true {
		t.Fatalf("expected think=true, got %#v", p)
	}
	if p := resolveReasoningBodyPatch(domainmodel.ProtocolOllamaChat, domainmodel.ModelCapabilities{}, "off"); p["think"] != false {
		t.Fatalf("expected think=false, got %#v", p)
	}
}
