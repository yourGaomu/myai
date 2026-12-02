package mapper

import (
	"myai/core/adapter/persistence/mongo/po"
	domain "myai/core/domain/modelroute"
)

func ModelRouteGroupDocumentFromDomain(group domain.Group) po.ModelRouteGroupDocument {
	intents := make([]po.ModelRouteIntentGroupDocument, 0, len(group.IntentGroups))
	for _, intent := range group.IntentGroups {
		intents = append(intents, po.ModelRouteIntentGroupDocument{
			ID: intent.ID, Name: intent.Name, Description: intent.Description,
			Examples: append([]string(nil), intent.Examples...),
		})
	}
	rules := make([]po.ModelRouteRuleDocument, 0, len(group.Rules))
	for _, rule := range group.Rules {
		conditions := make([]po.ModelRouteRuleConditionDocument, 0, len(rule.Conditions))
		for _, condition := range rule.Conditions {
			conditions = append(conditions, po.ModelRouteRuleConditionDocument{Type: string(condition.Type), Value: condition.Value})
		}
		rules = append(rules, po.ModelRouteRuleDocument{
			ID: rule.ID, Name: rule.Name, Priority: rule.Priority, MatchMode: string(rule.MatchMode),
			TargetModelID: rule.TargetModelID, Conditions: conditions,
		})
	}
	return po.ModelRouteGroupDocument{
		ID: group.ID, Name: group.Name, Enabled: group.Enabled,
		Strategy: string(group.Strategy), FallbackEnabled: group.FallbackEnabled,
		Members:        append([]string(nil), group.Members...),
		PlannerModelID: group.PlannerModelID, PlannerFallbacks: append([]string(nil), group.PlannerFallbacks...),
		ExecutorModelID: group.ExecutorModelID, ExecutorFallbacks: append([]string(nil), group.ExecutorFallbacks...),
		IntentModelID: group.IntentModelID, IntentConfidence: group.IntentConfidence, IntentGroups: intents, Rules: rules,
		CreatedAt: group.CreatedAt, UpdatedAt: group.UpdatedAt,
	}
}

func ModelRouteGroupDomainFromDocument(document po.ModelRouteGroupDocument) domain.Group {
	intents := make([]domain.IntentGroup, 0, len(document.IntentGroups))
	for _, intent := range document.IntentGroups {
		intents = append(intents, domain.IntentGroup{ID: intent.ID, Name: intent.Name, Description: intent.Description, Examples: append([]string(nil), intent.Examples...)})
	}
	rules := make([]domain.Rule, 0, len(document.Rules))
	for _, rule := range document.Rules {
		conditions := make([]domain.RuleCondition, 0, len(rule.Conditions))
		for _, condition := range rule.Conditions {
			conditions = append(conditions, domain.RuleCondition{Type: domain.RuleConditionType(condition.Type), Value: condition.Value})
		}
		rules = append(rules, domain.Rule{
			ID: rule.ID, Name: rule.Name, Priority: rule.Priority, MatchMode: domain.RuleMatchMode(rule.MatchMode),
			TargetModelID: rule.TargetModelID, Conditions: conditions,
		})
	}
	return domain.Normalize(domain.Group{
		ID: document.ID, Name: document.Name, Enabled: document.Enabled,
		Strategy: domain.Strategy(document.Strategy), FallbackEnabled: document.FallbackEnabled,
		Members:        append([]string(nil), document.Members...),
		PlannerModelID: document.PlannerModelID, PlannerFallbacks: append([]string(nil), document.PlannerFallbacks...),
		ExecutorModelID: document.ExecutorModelID, ExecutorFallbacks: append([]string(nil), document.ExecutorFallbacks...),
		IntentModelID: document.IntentModelID, IntentConfidence: document.IntentConfidence, IntentGroups: intents, Rules: rules,
		CreatedAt: document.CreatedAt, UpdatedAt: document.UpdatedAt,
	})
}
