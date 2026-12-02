package model

import (
	"encoding/json"
	"fmt"
	"strings"
)

// InputCapability describes an input modality a configured model can accept.
// The metadata is broader than the current GenerateRequest wire format so
// routing can make capability decisions before a request is built.
type InputCapability string

const (
	InputCapabilityText  InputCapability = "text"
	InputCapabilityImage InputCapability = "image"
	InputCapabilityVideo InputCapability = "video"
	InputCapabilityPDF   InputCapability = "pdf"
)

// ModelCapabilities is the user-visible capability profile for one model.
// InputTypes always contains text after normalization. A zero profile means
// that the caller did not provide overrides and protocol defaults may be used.
type ModelCapabilities struct {
	InputTypes                 []InputCapability
	StructuredOutput           bool
	NativeWebSearch            bool
	ConversationSystemMessages bool
	ReasoningLevels            []string
	ReasoningParameterMapping  string
}

func (capabilities ModelCapabilities) IsZero() bool {
	return len(capabilities.InputTypes) == 0 &&
		!capabilities.StructuredOutput &&
		!capabilities.NativeWebSearch &&
		!capabilities.ConversationSystemMessages &&
		len(capabilities.ReasoningLevels) == 0 &&
		strings.TrimSpace(capabilities.ReasoningParameterMapping) == ""
}

func (capabilities ModelCapabilities) SupportsInput(input InputCapability) bool {
	input = normalizeInputCapability(input)
	for _, current := range capabilities.InputTypes {
		if normalizeInputCapability(current) == input {
			return true
		}
	}
	return false
}

// DefaultCapabilities returns conservative adapter defaults. Video and PDF
// are not enabled by default because the current chat request wire format
// does not yet carry those binary modalities.
func DefaultCapabilities(protocol Protocol) ModelCapabilities {
	capabilities := ModelCapabilities{
		InputTypes:                 []InputCapability{InputCapabilityText},
		ConversationSystemMessages: true,
	}
	switch NormalizeProtocol(protocol) {
	case ProtocolOpenAIChatCompletions, ProtocolAnthropicMessages, ProtocolMistralChat, ProtocolGoogleGenerativeAI:
		capabilities.InputTypes = append(capabilities.InputTypes, InputCapabilityImage)
	}
	return capabilities
}

// NormalizeCapabilities preserves explicit user selections while filling
// legacy configurations that predate the capability profile.
func NormalizeCapabilities(capabilities ModelCapabilities, protocol Protocol) ModelCapabilities {
	if capabilities.IsZero() {
		capabilities = DefaultCapabilities(protocol)
	}
	seen := make(map[InputCapability]struct{}, len(capabilities.InputTypes)+1)
	inputs := make([]InputCapability, 0, len(capabilities.InputTypes)+1)
	for _, input := range capabilities.InputTypes {
		input = normalizeInputCapability(input)
		if input == "" {
			continue
		}
		if _, ok := seen[input]; ok {
			continue
		}
		seen[input] = struct{}{}
		inputs = append(inputs, input)
	}
	if _, ok := seen[InputCapabilityText]; !ok {
		inputs = append([]InputCapability{InputCapabilityText}, inputs...)
	}
	capabilities.InputTypes = inputs
	levels := make([]string, 0, len(capabilities.ReasoningLevels))
	levelSeen := make(map[string]struct{}, len(capabilities.ReasoningLevels))
	for _, level := range capabilities.ReasoningLevels {
		level = strings.TrimSpace(level)
		if level == "" {
			continue
		}
		key := strings.ToLower(level)
		if _, ok := levelSeen[key]; ok {
			continue
		}
		levelSeen[key] = struct{}{}
		levels = append(levels, level)
	}
	capabilities.ReasoningLevels = levels
	capabilities.ReasoningParameterMapping = strings.TrimSpace(capabilities.ReasoningParameterMapping)
	return capabilities
}

func ValidateCapabilities(capabilities ModelCapabilities) error {
	for _, input := range capabilities.InputTypes {
		if normalizeInputCapability(input) == "" {
			return fmt.Errorf("unsupported model input capability: %q", input)
		}
	}
	if mapping := strings.TrimSpace(capabilities.ReasoningParameterMapping); mapping != "" {
		var object map[string]any
		if err := json.Unmarshal([]byte(mapping), &object); err != nil {
			return fmt.Errorf("reasoning parameter mapping must be valid JSON: %w", err)
		}
	}
	return nil
}

func normalizeInputCapability(input InputCapability) InputCapability {
	switch strings.ToLower(strings.TrimSpace(string(input))) {
	case string(InputCapabilityText):
		return InputCapabilityText
	case string(InputCapabilityImage):
		return InputCapabilityImage
	case string(InputCapabilityVideo):
		return InputCapabilityVideo
	case string(InputCapabilityPDF), "pdf/document", "document":
		return InputCapabilityPDF
	default:
		return ""
	}
}
