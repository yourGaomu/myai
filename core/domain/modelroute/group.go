package modelroute

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

const SelectionPrefix = "group/"

type Strategy string

const (
	StrategyPerTurnFixed     Strategy = "per_turn_fixed"
	StrategySessionPreferred Strategy = "session_preferred"
	StrategyStaged           Strategy = "staged"
)

type Role string

const (
	RolePlanner  Role = "planner"
	RoleExecutor Role = "executor"
)

type RuleMatchMode string

const (
	RuleMatchAll RuleMatchMode = "all"
	RuleMatchAny RuleMatchMode = "any"
)

type RuleConditionType string

const (
	RuleConditionImage          RuleConditionType = "image"
	RuleConditionInputTokensGTE RuleConditionType = "input_tokens_gte"
	RuleConditionInputTokensLTE RuleConditionType = "input_tokens_lte"
	RuleConditionAgentMode      RuleConditionType = "agent_mode"
	RuleConditionIntentGroup    RuleConditionType = "intent_group"
)

type IntentGroup struct {
	ID          string
	Name        string
	Description string
	Examples    []string
}

type RuleCondition struct {
	Type  RuleConditionType
	Value string
}

type Rule struct {
	ID            string
	Name          string
	Priority      int
	MatchMode     RuleMatchMode
	TargetModelID string
	Conditions    []RuleCondition
}

type Group struct {
	ID                string
	Name              string
	Enabled           bool
	Strategy          Strategy
	FallbackEnabled   bool
	Members           []string
	PlannerModelID    string
	PlannerFallbacks  []string
	ExecutorModelID   string
	ExecutorFallbacks []string
	IntentModelID     string
	IntentConfidence  float64
	IntentGroups      []IntentGroup
	Rules             []Rule
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

func (group Group) Validate() error {
	group.ID = strings.TrimSpace(group.ID)
	if group.ID == "" || strings.ContainsAny(group.ID, " \t\r\n/") {
		return errors.New("route group id must be non-empty and cannot contain spaces or slashes")
	}
	if strings.TrimSpace(group.Name) == "" {
		return errors.New("route group name is empty")
	}
	strategy := group.Strategy
	if strategy == "" {
		strategy = StrategyPerTurnFixed
	}
	if strategy != StrategyPerTurnFixed && strategy != StrategySessionPreferred && strategy != StrategyStaged {
		return fmt.Errorf("unsupported route group strategy: %s", strategy)
	}
	if len(group.Members) == 0 {
		return errors.New("route group must contain at least one model")
	}
	seen := make(map[string]struct{}, len(group.Members))
	for _, memberID := range group.Members {
		memberID = strings.TrimSpace(memberID)
		if memberID == "" || strings.HasPrefix(memberID, SelectionPrefix) {
			return errors.New("route group members must reference concrete model ids")
		}
		if _, ok := seen[memberID]; ok {
			return fmt.Errorf("duplicate route group member: %s", memberID)
		}
		seen[memberID] = struct{}{}
	}
	if strategy == StrategyStaged {
		members := make(map[string]struct{}, len(group.Members))
		for _, memberID := range group.Members {
			members[strings.TrimSpace(memberID)] = struct{}{}
		}
		for _, modelID := range []string{group.PlannerModelID, group.ExecutorModelID} {
			modelID = strings.TrimSpace(modelID)
			if modelID == "" {
				return errors.New("staged route groups require planner and executor models")
			}
			if _, ok := members[modelID]; !ok {
				return fmt.Errorf("staged role model is not a route group member: %s", modelID)
			}
		}
		for _, modelID := range append(append([]string(nil), group.PlannerFallbacks...), group.ExecutorFallbacks...) {
			modelID = strings.TrimSpace(modelID)
			if _, ok := members[modelID]; !ok {
				return fmt.Errorf("staged role fallback is not a route group member: %s", modelID)
			}
		}
	}
	intentIDs := make(map[string]struct{}, len(group.IntentGroups))
	for _, intent := range group.IntentGroups {
		id := strings.TrimSpace(intent.ID)
		if id == "" || strings.TrimSpace(intent.Name) == "" {
			return errors.New("route intent groups require an id and name")
		}
		if _, ok := intentIDs[id]; ok {
			return fmt.Errorf("duplicate route intent group: %s", id)
		}
		intentIDs[id] = struct{}{}
	}
	if strings.HasPrefix(strings.TrimSpace(group.IntentModelID), SelectionPrefix) {
		return errors.New("route intent classifier must reference a concrete model")
	}
	if group.IntentConfidence < 0 || group.IntentConfidence > 1 {
		return errors.New("route intent confidence must be between 0 and 1")
	}
	ruleIDs := make(map[string]struct{}, len(group.Rules))
	for _, rule := range group.Rules {
		id := strings.TrimSpace(rule.ID)
		if id == "" || strings.TrimSpace(rule.Name) == "" {
			return errors.New("route rules require an id and name")
		}
		if _, ok := ruleIDs[id]; ok {
			return fmt.Errorf("duplicate route rule: %s", id)
		}
		ruleIDs[id] = struct{}{}
		if _, ok := seen[strings.TrimSpace(rule.TargetModelID)]; !ok {
			return fmt.Errorf("route rule target is not a group member: %s", rule.TargetModelID)
		}
		mode := rule.MatchMode
		if mode == "" {
			mode = RuleMatchAll
		}
		if mode != RuleMatchAll && mode != RuleMatchAny {
			return fmt.Errorf("unsupported route rule match mode: %s", mode)
		}
		if len(rule.Conditions) == 0 {
			return fmt.Errorf("route rule %s requires at least one condition", id)
		}
		for _, condition := range rule.Conditions {
			switch condition.Type {
			case RuleConditionImage:
				if value := strings.TrimSpace(condition.Value); value != "true" && value != "false" {
					return fmt.Errorf("route rule %s image condition must be true or false", id)
				}
			case RuleConditionInputTokensGTE, RuleConditionInputTokensLTE:
				threshold, err := strconv.Atoi(strings.TrimSpace(condition.Value))
				if err != nil || threshold < 1 {
					return fmt.Errorf("route rule %s has an invalid input token threshold", id)
				}
			case RuleConditionAgentMode:
				if condition.Value != "chat" && condition.Value != "plan" {
					return fmt.Errorf("route rule %s agent mode must be chat or plan", id)
				}
			case RuleConditionIntentGroup:
				if _, ok := intentIDs[strings.TrimSpace(condition.Value)]; !ok {
					return fmt.Errorf("route rule %s references an unknown intent group: %s", id, condition.Value)
				}
			default:
				return fmt.Errorf("route rule %s has an unsupported condition: %s", id, condition.Type)
			}
		}
	}
	return nil
}

func (group Group) SelectionID() string {
	return SelectionPrefix + strings.TrimSpace(group.ID)
}

func ParseSelectionID(selectionID string) (string, bool) {
	selectionID = strings.TrimSpace(selectionID)
	if !strings.HasPrefix(selectionID, SelectionPrefix) {
		return "", false
	}
	id := strings.TrimSpace(strings.TrimPrefix(selectionID, SelectionPrefix))
	return id, id != "" && !strings.Contains(id, "/")
}

func Normalize(group Group) Group {
	group.ID = strings.TrimSpace(group.ID)
	group.Name = strings.TrimSpace(group.Name)
	if group.Strategy == "" {
		group.Strategy = StrategyPerTurnFixed
	}
	for index := range group.Members {
		group.Members[index] = strings.TrimSpace(group.Members[index])
	}
	group.PlannerModelID = strings.TrimSpace(group.PlannerModelID)
	group.ExecutorModelID = strings.TrimSpace(group.ExecutorModelID)
	for index := range group.PlannerFallbacks {
		group.PlannerFallbacks[index] = strings.TrimSpace(group.PlannerFallbacks[index])
	}
	for index := range group.ExecutorFallbacks {
		group.ExecutorFallbacks[index] = strings.TrimSpace(group.ExecutorFallbacks[index])
	}
	group.IntentModelID = strings.TrimSpace(group.IntentModelID)
	for index := range group.IntentGroups {
		group.IntentGroups[index].ID = strings.TrimSpace(group.IntentGroups[index].ID)
		group.IntentGroups[index].Name = strings.TrimSpace(group.IntentGroups[index].Name)
		group.IntentGroups[index].Description = strings.TrimSpace(group.IntentGroups[index].Description)
		for exampleIndex := range group.IntentGroups[index].Examples {
			group.IntentGroups[index].Examples[exampleIndex] = strings.TrimSpace(group.IntentGroups[index].Examples[exampleIndex])
		}
	}
	for index := range group.Rules {
		group.Rules[index].ID = strings.TrimSpace(group.Rules[index].ID)
		group.Rules[index].Name = strings.TrimSpace(group.Rules[index].Name)
		group.Rules[index].TargetModelID = strings.TrimSpace(group.Rules[index].TargetModelID)
		if group.Rules[index].MatchMode == "" {
			group.Rules[index].MatchMode = RuleMatchAll
		}
		for conditionIndex := range group.Rules[index].Conditions {
			group.Rules[index].Conditions[conditionIndex].Value = strings.TrimSpace(group.Rules[index].Conditions[conditionIndex].Value)
		}
	}
	return group
}
