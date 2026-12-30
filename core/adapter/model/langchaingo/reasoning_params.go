package langchaingo

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	generation "myai/core/domain/generation"
	domainmodel "myai/core/domain/model"
	corellm "myai/core/llm"
)

func resolveReasoningBodyPatch(
	protocol domainmodel.Protocol,
	capabilities domainmodel.ModelCapabilities,
	rawLevel string,
) map[string]any {
	level := generation.NormalizeReasoningLevel(rawLevel)
	if level == "" {
		return nil
	}
	protocol = domainmodel.NormalizeProtocol(protocol)

	// Priority 1: explicit per-model reasoning parameter mapping JSON.
	if mappingRaw := strings.TrimSpace(capabilities.ReasoningParameterMapping); mappingRaw != "" {
		var mapping map[string]any
		if err := json.Unmarshal([]byte(mappingRaw), &mapping); err == nil {
			for k, v := range mapping {
				if strings.EqualFold(strings.TrimSpace(k), level) {
					if obj, ok := v.(map[string]any); ok {
						cloned := make(map[string]any, len(obj))
						for okKey, okVal := range obj {
							cloned[okKey] = okVal
						}
						return cloned
					}
					return wrapScalarReasoningParam(protocol, v)
				}
			}
		}
	}

	// Priority 2: safe protocol defaults.
	switch protocol {
	case domainmodel.ProtocolOpenAIChatCompletions, domainmodel.ProtocolMistralChat:
		if level == "off" {
			return nil
		}
		return map[string]any{"reasoning_effort": level}
	case domainmodel.ProtocolAnthropicMessages:
		if level == "off" {
			return map[string]any{"thinking": map[string]any{"type": "disabled"}}
		}
		return map[string]any{
			"thinking": map[string]any{
				"type":          "enabled",
				"budget_tokens": reasoningBudgetTokens(level),
			},
		}
	case domainmodel.ProtocolGoogleGenerativeAI:
		if level == "off" {
			return map[string]any{
				"generationConfig": map[string]any{
					"thinkingConfig": map[string]any{"thinkingBudget": 0},
				},
			}
		}
		return map[string]any{
			"generationConfig": map[string]any{
				"thinkingConfig": map[string]any{"thinkingBudget": reasoningBudgetTokens(level)},
			},
		}
	case domainmodel.ProtocolOllamaChat:
		return map[string]any{"think": level != "off"}
	default:
		return nil
	}
}

func wrapScalarReasoningParam(protocol domainmodel.Protocol, value any) map[string]any {
	switch protocol {
	case domainmodel.ProtocolOpenAIChatCompletions, domainmodel.ProtocolMistralChat:
		return map[string]any{"reasoning_effort": value}
	case domainmodel.ProtocolOllamaChat:
		return map[string]any{"think": value}
	case domainmodel.ProtocolAnthropicMessages:
		if s, ok := value.(string); ok {
			if strings.EqualFold(s, "disabled") || strings.EqualFold(s, "off") {
				return map[string]any{"thinking": map[string]any{"type": "disabled"}}
			}
		}
		if num, ok := value.(float64); ok && num > 0 {
			return map[string]any{"thinking": map[string]any{"type": "enabled", "budget_tokens": int(num)}}
		}
		return map[string]any{"thinking": value}
	case domainmodel.ProtocolGoogleGenerativeAI:
		return map[string]any{
			"generationConfig": map[string]any{
				"thinkingConfig": map[string]any{"thinkingBudget": value},
			},
		}
	default:
		return nil
	}
}

func reasoningBudgetTokens(level string) int {
	switch level {
	case "low":
		return 2048
	case "medium":
		return 8192
	case "high":
		return 16384
	case "xhigh":
		return 24576
	case "max":
		return 32768
	default:
		return 8192
	}
}

// applyReasoningJSONPatch merges patch keys into payload (recursing into nested objects)
// and enforces Anthropic's extended thinking parameter invariants.
func applyReasoningJSONPatch(
	payload map[string]json.RawMessage,
	patch map[string]any,
	protocol domainmodel.Protocol,
) bool {
	if len(patch) == 0 {
		return false
	}
	if err := mergeJSONPatch(payload, patch); err != nil {
		return false
	}
	if domainmodel.NormalizeProtocol(protocol) == domainmodel.ProtocolAnthropicMessages {
		if rawThinking, ok := payload["thinking"]; ok {
			var thinking struct {
				Type         string `json:"type"`
				BudgetTokens int    `json:"budget_tokens"`
			}
			if err := json.Unmarshal(rawThinking, &thinking); err == nil && thinking.Type == "enabled" {
				delete(payload, "temperature")
				delete(payload, "top_p")
				if thinking.BudgetTokens > 0 {
					var maxTokens int
					if rawMax, exists := payload["max_tokens"]; exists {
						_ = json.Unmarshal(rawMax, &maxTokens)
					}
					if maxTokens <= thinking.BudgetTokens {
						bumped := thinking.BudgetTokens + 4096
						if bumped > generation.MaxOutputTokensLimit {
							bumped = generation.MaxOutputTokensLimit
						}
						payload["max_tokens"], _ = json.Marshal(bumped)
					}
				}
			}
		}
	}
	return true
}

func mergeJSONPatch(target map[string]json.RawMessage, patch map[string]any) error {
	for key, val := range patch {
		if nestedPatch, ok := val.(map[string]any); ok {
			existing := make(map[string]json.RawMessage)
			if raw, exists := target[key]; exists && len(raw) > 0 {
				_ = json.Unmarshal(raw, &existing)
			}
			if err := mergeJSONPatch(existing, nestedPatch); err != nil {
				return err
			}
			encoded, err := json.Marshal(existing)
			if err != nil {
				return err
			}
			target[key] = encoded
			continue
		}
		encoded, err := json.Marshal(val)
		if err != nil {
			return err
		}
		target[key] = encoded
	}
	return nil
}

type ollamaReasoningTransport struct {
	base         http.RoundTripper
	capabilities domainmodel.ModelCapabilities
}

func (t ollamaReasoningTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	level := corellm.RequestReasoningLevel(request.Context())
	if request.Body == nil || level == "" || !strings.HasSuffix(request.URL.Path, "/api/chat") {
		return t.base.RoundTrip(request)
	}
	patch := resolveReasoningBodyPatch(domainmodel.ProtocolOllamaChat, t.capabilities, level)
	if len(patch) == 0 {
		return t.base.RoundTrip(request)
	}
	body, err := io.ReadAll(request.Body)
	request.Body.Close()
	if err != nil {
		return nil, fmt.Errorf("read Ollama reasoning request: %w", err)
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("decode Ollama reasoning request: %w", err)
	}
	if applyReasoningJSONPatch(payload, patch, domainmodel.ProtocolOllamaChat) {
		body, err = json.Marshal(payload)
		if err != nil {
			return nil, err
		}
	}
	clone := request.Clone(request.Context())
	clone.Body = io.NopCloser(bytes.NewReader(body))
	clone.ContentLength = int64(len(body))
	clone.GetBody = func() (io.ReadCloser, error) { return io.NopCloser(bytes.NewReader(body)), nil }
	return t.base.RoundTrip(clone)
}
