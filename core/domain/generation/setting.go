package generation

import (
	"fmt"
	"math"
	"strings"
)

const (
	DefaultTemperature     = 0.7
	DefaultTopP            = 1.0
	DefaultMaxOutputTokens = 2048
	MaxOutputTokensLimit   = 131072
)

var validReasoningLevels = map[string]struct{}{
	"":       {},
	"off":    {},
	"low":    {},
	"medium": {},
	"high":   {},
	"xhigh":  {},
	"max":    {},
}

func NormalizeReasoningLevel(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

func IsValidReasoningLevel(level string) bool {
	_, ok := validReasoningLevels[NormalizeReasoningLevel(level)]
	return ok
}

type Settings struct {
	Temperature     *float64
	TopP            *float64
	MaxOutputTokens *int
	ReasoningLevel  *string
}

type ResolvedSettings struct {
	Temperature     float64
	TopP            float64
	MaxOutputTokens int
	ReasoningLevel  string
}

func (settings ResolvedSettings) Validate() error {
	var reasoning *string
	if normalized := NormalizeReasoningLevel(settings.ReasoningLevel); normalized != "" {
		reasoning = &normalized
	} else if settings.ReasoningLevel != "" {
		// Preserve whitespace-only strings? Normalize treats them as empty.
		reasoning = nil
	}
	return Validate(Settings{
		Temperature:     &settings.Temperature,
		TopP:            &settings.TopP,
		MaxOutputTokens: &settings.MaxOutputTokens,
		ReasoningLevel:  reasoning,
	})
}

func SystemDefaults() ResolvedSettings {
	return ResolvedSettings{
		Temperature:     DefaultTemperature,
		TopP:            DefaultTopP,
		MaxOutputTokens: DefaultMaxOutputTokens,
	}
}

func Clone(settings Settings) Settings {
	return Settings{
		Temperature:     cloneFloat64(settings.Temperature),
		TopP:            cloneFloat64(settings.TopP),
		MaxOutputTokens: cloneInt(settings.MaxOutputTokens),
		ReasoningLevel:  cloneReasoningLevel(settings.ReasoningLevel),
	}
}

func Validate(settings Settings) error {
	if settings.Temperature != nil {
		value := *settings.Temperature
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return fmt.Errorf("temperature must be finite")
		}
		if value < 0 || value > 2 {
			return fmt.Errorf("temperature must be between 0 and 2")
		}
	}
	if settings.TopP != nil {
		value := *settings.TopP
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return fmt.Errorf("top_p must be finite")
		}
		if value < 0 || value > 1 {
			return fmt.Errorf("top_p must be between 0 and 1")
		}
	}
	if settings.MaxOutputTokens != nil {
		value := *settings.MaxOutputTokens
		if value < 1 || value > MaxOutputTokensLimit {
			return fmt.Errorf("max_output_tokens must be between 1 and %d", MaxOutputTokensLimit)
		}
	}
	if settings.ReasoningLevel != nil {
		level := NormalizeReasoningLevel(*settings.ReasoningLevel)
		if !IsValidReasoningLevel(level) {
			return fmt.Errorf("unsupported reasoning_level: %q", *settings.ReasoningLevel)
		}
	}
	return nil
}

func Resolve(
	modelDefaults Settings,
	sessionOverrides Settings,
) (ResolvedSettings, error) {
	if err := Validate(modelDefaults); err != nil {
		return ResolvedSettings{}, fmt.Errorf("invalid model generation settings: %w", err)
	}
	if err := Validate(sessionOverrides); err != nil {
		return ResolvedSettings{}, fmt.Errorf("invalid session generation settings: %w", err)
	}

	resolved := SystemDefaults()
	apply(&resolved, modelDefaults)
	apply(&resolved, sessionOverrides)
	return resolved, nil
}

func apply(target *ResolvedSettings, source Settings) {
	if source.Temperature != nil {
		target.Temperature = *source.Temperature
	}
	if source.TopP != nil {
		target.TopP = *source.TopP
	}
	if source.MaxOutputTokens != nil {
		target.MaxOutputTokens = *source.MaxOutputTokens
	}
	if source.ReasoningLevel != nil {
		target.ReasoningLevel = NormalizeReasoningLevel(*source.ReasoningLevel)
	}
}

func cloneReasoningLevel(value *string) *string {
	if value == nil {
		return nil
	}
	normalized := NormalizeReasoningLevel(*value)
	if normalized == "" {
		return nil
	}
	return &normalized
}

func cloneFloat64(value *float64) *float64 {
	if value == nil {
		return nil
	}
	cloned := *value
	return &cloned
}

func cloneInt(value *int) *int {
	if value == nil {
		return nil
	}
	cloned := *value
	return &cloned
}
