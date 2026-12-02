package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	generationcommand "myai/core/application/chat/generation/command"
	"myai/core/contextmgr"
	domainmessage "myai/core/domain/message"
	domain "myai/core/domain/modelroute"
	modelport "myai/core/port/model"
	"myai/core/session"
)

const routeIntentPrompt = "Classify the user's latest request into exactly one of the provided intent groups. Use only the supplied IDs. If none fits, return unknown. Return JSON only: {\"intent_group\":\"ID or unknown\",\"confidence\":0.0}"

// ClassifyIntent performs a bounded, tool-free classification call and rejects
// malformed IDs, low confidence, timeouts, and unavailable classifier models.
func (s Service) ClassifyIntent(ctx context.Context, group domain.Group, current *session.Session) (string, error) {
	if len(group.IntentGroups) == 0 || strings.TrimSpace(group.IntentModelID) == "" {
		return "unknown", nil
	}
	if current == nil || s.Models == nil {
		return "unknown", errors.New("route intent classifier is unavailable")
	}
	model := s.Models.GetModel(group.IntentModelID)
	if model == nil {
		return "unknown", fmt.Errorf("route intent model is not registered: %s", group.IntentModelID)
	}
	index := contextmgr.LatestUserInputIndex(current.Messages)
	if index < 0 || index >= len(current.Messages) {
		return "unknown", nil
	}
	latest := strings.TrimSpace(current.Messages[index].Text())
	if latest == "" {
		return "unknown", nil
	}
	if runes := []rune(latest); len(runes) > 4000 {
		latest = string(runes[:4000])
	}
	var candidates strings.Builder
	for _, intent := range group.IntentGroups {
		candidates.WriteString("- ")
		candidates.WriteString(intent.ID)
		candidates.WriteString(": ")
		candidates.WriteString(intent.Name)
		if intent.Description != "" {
			candidates.WriteString(" — ")
			candidates.WriteString(intent.Description)
		}
		for _, example := range intent.Examples {
			if runes := []rune(example); len(runes) > 500 {
				example = string(runes[:500])
			}
			candidates.WriteString("; example: ")
			candidates.WriteString(example)
		}
		candidates.WriteByte('\n')
	}
	request := modelport.GenerateRequest{Messages: []domainmessage.Message{
		domainmessage.Text(domainmessage.RoleSystem, routeIntentPrompt),
		domainmessage.Text(domainmessage.RoleUser, "Candidate intent groups:\n"+candidates.String()+"\nLatest request:\n"+latest),
	}}
	classificationCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	result, err := model.Generate(classificationCtx, request)
	if err != nil {
		return "unknown", fmt.Errorf("route intent classification failed: %w", err)
	}
	var output map[string]json.RawMessage
	if err := json.Unmarshal([]byte(strings.TrimSpace(result.Content)), &output); err != nil {
		return "unknown", fmt.Errorf("decode route intent classification: %w", err)
	}
	var intentID string
	var confidence float64
	if err := json.Unmarshal(output["intent_group"], &intentID); err != nil {
		return "unknown", fmt.Errorf("decode route intent id: %w", err)
	}
	if err := json.Unmarshal(output["confidence"], &confidence); err != nil {
		return "unknown", fmt.Errorf("decode route intent confidence: %w", err)
	}
	if confidence < group.IntentConfidence || confidence > 1 {
		return "unknown", nil
	}
	for _, intent := range group.IntentGroups {
		if intentID == intent.ID {
			return intentID, nil
		}
	}
	return "unknown", nil
}

func MatchRouteRule(rules []domain.Rule, current *session.Session, candidates []generationcommand.ModelCandidate, intent string, hasIntent bool) (string, bool) {
	mode := "chat"
	if current != nil && session.NormalizeAgentMode(current.AgentMode) == session.AgentModePlan {
		mode = "plan"
	}
	index := -1
	if current != nil {
		index = contextmgr.LatestUserInputIndex(current.Messages)
	}
	text := ""
	if current != nil && index >= 0 && index < len(current.Messages) {
		text = current.Messages[index].Text()
	}
	inputTokens := contextmgr.EstimateTextTokens(text)
	needsImage := latestRequestHasImage(text)
	memberAllowed := make(map[string]bool, len(candidates))
	for _, candidate := range candidates {
		memberAllowed[candidate.ID] = true
	}
	for _, rule := range rules {
		if !memberAllowed[rule.TargetModelID] {
			continue
		}
		allKnownMatch, anyKnownTrue := true, false
		unknownIntent := false
		ruleMode := rule.MatchMode
		if ruleMode == "" {
			ruleMode = domain.RuleMatchAll
		}
		for _, condition := range rule.Conditions {
			matched, unknown := false, false
			switch condition.Type {
			case domain.RuleConditionImage:
				matched = needsImage == (condition.Value == "true")
			case domain.RuleConditionInputTokensGTE:
				threshold, _ := strconv.Atoi(condition.Value)
				matched = inputTokens >= threshold
			case domain.RuleConditionInputTokensLTE:
				threshold, _ := strconv.Atoi(condition.Value)
				matched = inputTokens <= threshold
			case domain.RuleConditionAgentMode:
				matched = mode == condition.Value
			case domain.RuleConditionIntentGroup:
				if !hasIntent {
					unknown, unknownIntent = true, true
				} else {
					matched = intent == condition.Value
				}
			}
			if unknown {
				continue
			}
			if matched {
				anyKnownTrue = true
			} else {
				allKnownMatch = false
				if ruleMode == domain.RuleMatchAll {
					break
				}
			}
		}
		if ruleMode == domain.RuleMatchAll {
			if allKnownMatch && (!unknownIntent || hasIntent) {
				return rule.TargetModelID, true
			}
			continue
		}
		if anyKnownTrue {
			return rule.TargetModelID, true
		}
	}
	return "", false
}

func RouteRulesMayNeedIntent(rules []domain.Rule, current *session.Session, candidates []generationcommand.ModelCandidate) bool {
	allowed := make(map[string]bool, len(candidates))
	for _, candidate := range candidates {
		allowed[candidate.ID] = true
	}
	mode := "chat"
	if current != nil && session.NormalizeAgentMode(current.AgentMode) == session.AgentModePlan {
		mode = "plan"
	}
	input := ""
	if current != nil {
		index := contextmgr.LatestUserInputIndex(current.Messages)
		if index >= 0 && index < len(current.Messages) {
			input = current.Messages[index].Text()
		}
	}
	tokens, image := contextmgr.EstimateTextTokens(input), latestRequestHasImage(input)
	for _, rule := range rules {
		if !allowed[rule.TargetModelID] {
			continue
		}
		usesIntent, knownMatch, knownFalse := false, false, false
		for _, condition := range rule.Conditions {
			if condition.Type == domain.RuleConditionIntentGroup {
				usesIntent = true
				continue
			}
			matched := false
			switch condition.Type {
			case domain.RuleConditionImage:
				matched = image == (condition.Value == "true")
			case domain.RuleConditionInputTokensGTE:
				threshold, _ := strconv.Atoi(condition.Value)
				matched = tokens >= threshold
			case domain.RuleConditionInputTokensLTE:
				threshold, _ := strconv.Atoi(condition.Value)
				matched = tokens <= threshold
			case domain.RuleConditionAgentMode:
				matched = mode == condition.Value
			}
			if matched {
				knownMatch = true
			} else {
				knownFalse = true
			}
		}
		if len(rule.Conditions) == 0 {
			continue
		}
		ruleMode := rule.MatchMode
		if ruleMode == "" {
			ruleMode = domain.RuleMatchAll
		}
		if ruleMode == domain.RuleMatchAll {
			if knownFalse {
				continue
			}
			if usesIntent {
				return true
			}
			return false
		}
		if knownMatch {
			return false
		}
		if usesIntent {
			return true
		}
	}
	return false
}

func RouteRuleOrder(rules []domain.Rule) []domain.Rule {
	ordered := append([]domain.Rule(nil), rules...)
	sort.SliceStable(ordered, func(i, j int) bool {
		return ordered[i].Priority > ordered[j].Priority
	})
	return ordered
}

func latestRequestHasImage(text string) bool {
	return strings.Contains(strings.ToLower(text), `content_type="image/`)
}
