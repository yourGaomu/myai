package agent

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/gorilla/websocket"
	domain "myai/core/domain/modelroute"
	"myai/core/remote/protocol"
)

func (a *Agent) handleModelRouteGroupList(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	facade, ok := a.chatService.(ModelRouteGroupFacade)
	if !ok {
		return errors.New("route group service is unavailable")
	}
	groups, err := facade.ListModelRouteGroups(ctx)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeModelRouteGroupListResult, message.RequestID, message.SessionID, protocol.ModelRouteGroupListResultPayload{
		Groups: routeGroupSummaries(groups),
	})
}

func (a *Agent) handleModelRouteGroupSave(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.ModelRouteGroupSavePayload](message)
	if err != nil {
		return fmt.Errorf("decode route group save failed: %w", err)
	}
	facade, ok := a.chatService.(ModelRouteGroupFacade)
	if !ok {
		return errors.New("route group service is unavailable")
	}
	a.requestMu.Lock()
	defer a.requestMu.Unlock()
	group := payload.Group
	saved, err := facade.SaveModelRouteGroup(ctx, domain.Group{
		ID: strings.TrimSpace(group.ID), Name: group.Name, Enabled: group.Enabled,
		Strategy: domain.Strategy(group.Strategy), FallbackEnabled: group.FallbackEnabled,
		Members:        append([]string(nil), group.Members...),
		PlannerModelID: group.PlannerModelID, PlannerFallbacks: append([]string(nil), group.PlannerFallbacks...),
		ExecutorModelID: group.ExecutorModelID, ExecutorFallbacks: append([]string(nil), group.ExecutorFallbacks...),
		IntentModelID: group.IntentModelID, IntentConfidence: group.IntentConfidence,
		IntentGroups: routeIntentGroupsFromProtocol(group.IntentGroups), Rules: routeRulesFromProtocol(group.Rules),
	})
	if err != nil {
		return err
	}
	groups, err := facade.ListModelRouteGroups(ctx)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeModelRouteGroupMutationResult, message.RequestID, message.SessionID, protocol.ModelRouteGroupMutationResultPayload{
		Group: routeGroupSummaryPointer(saved), Groups: routeGroupSummaries(groups),
		Models: modelSummaries(a.chatService.ListModels()), Message: fmt.Sprintf("Route group %s saved.", saved.Name),
	})
}

func (a *Agent) handleModelRouteGroupDelete(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.ModelRouteGroupDeletePayload](message)
	if err != nil {
		return fmt.Errorf("decode route group delete failed: %w", err)
	}
	facade, ok := a.chatService.(ModelRouteGroupFacade)
	if !ok {
		return errors.New("route group service is unavailable")
	}
	a.requestMu.Lock()
	defer a.requestMu.Unlock()
	if err := facade.DeleteModelRouteGroup(ctx, payload.ID); err != nil {
		return err
	}
	groups, err := facade.ListModelRouteGroups(ctx)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeModelRouteGroupMutationResult, message.RequestID, message.SessionID, protocol.ModelRouteGroupMutationResultPayload{
		DeletedID: payload.ID, Groups: routeGroupSummaries(groups), Models: modelSummaries(a.chatService.ListModels()),
		Message: fmt.Sprintf("Route group %s deleted.", payload.ID),
	})
}

func routeGroupSummaries(groups []domain.Group) []protocol.ModelRouteGroup {
	result := make([]protocol.ModelRouteGroup, 0, len(groups))
	for _, group := range groups {
		result = append(result, protocol.ModelRouteGroup{
			ID: group.ID, Name: group.Name, Enabled: group.Enabled, Strategy: string(group.Strategy),
			FallbackEnabled: group.FallbackEnabled, Members: append([]string(nil), group.Members...),
			PlannerModelID: group.PlannerModelID, PlannerFallbacks: append([]string(nil), group.PlannerFallbacks...),
			ExecutorModelID: group.ExecutorModelID, ExecutorFallbacks: append([]string(nil), group.ExecutorFallbacks...),
			IntentModelID: group.IntentModelID, IntentConfidence: group.IntentConfidence,
			IntentGroups: routeIntentGroupsToProtocol(group.IntentGroups), Rules: routeRulesToProtocol(group.Rules),
		})
	}
	return result
}

func routeGroupSummaryPointer(group domain.Group) *protocol.ModelRouteGroup {
	summary := protocol.ModelRouteGroup{
		ID: group.ID, Name: group.Name, Enabled: group.Enabled, Strategy: string(group.Strategy),
		FallbackEnabled: group.FallbackEnabled, Members: append([]string(nil), group.Members...),
		PlannerModelID: group.PlannerModelID, PlannerFallbacks: append([]string(nil), group.PlannerFallbacks...),
		ExecutorModelID: group.ExecutorModelID, ExecutorFallbacks: append([]string(nil), group.ExecutorFallbacks...),
		IntentModelID: group.IntentModelID, IntentConfidence: group.IntentConfidence,
		IntentGroups: routeIntentGroupsToProtocol(group.IntentGroups), Rules: routeRulesToProtocol(group.Rules),
	}
	return &summary
}

func routeIntentGroupsFromProtocol(groups []protocol.ModelRouteIntentGroup) []domain.IntentGroup {
	result := make([]domain.IntentGroup, 0, len(groups))
	for _, group := range groups {
		result = append(result, domain.IntentGroup{ID: group.ID, Name: group.Name, Description: group.Description, Examples: append([]string(nil), group.Examples...)})
	}
	return result
}

func routeIntentGroupsToProtocol(groups []domain.IntentGroup) []protocol.ModelRouteIntentGroup {
	result := make([]protocol.ModelRouteIntentGroup, 0, len(groups))
	for _, group := range groups {
		result = append(result, protocol.ModelRouteIntentGroup{ID: group.ID, Name: group.Name, Description: group.Description, Examples: append([]string(nil), group.Examples...)})
	}
	return result
}

func routeRulesFromProtocol(rules []protocol.ModelRouteRule) []domain.Rule {
	result := make([]domain.Rule, 0, len(rules))
	for _, rule := range rules {
		conditions := make([]domain.RuleCondition, 0, len(rule.Conditions))
		for _, condition := range rule.Conditions {
			conditions = append(conditions, domain.RuleCondition{Type: domain.RuleConditionType(condition.Type), Value: condition.Value})
		}
		result = append(result, domain.Rule{ID: rule.ID, Name: rule.Name, Priority: rule.Priority, MatchMode: domain.RuleMatchMode(rule.MatchMode), TargetModelID: rule.TargetModelID, Conditions: conditions})
	}
	return result
}

func routeRulesToProtocol(rules []domain.Rule) []protocol.ModelRouteRule {
	result := make([]protocol.ModelRouteRule, 0, len(rules))
	for _, rule := range rules {
		conditions := make([]protocol.ModelRouteRuleCondition, 0, len(rule.Conditions))
		for _, condition := range rule.Conditions {
			conditions = append(conditions, protocol.ModelRouteRuleCondition{Type: string(condition.Type), Value: condition.Value})
		}
		result = append(result, protocol.ModelRouteRule{ID: rule.ID, Name: rule.Name, Priority: rule.Priority, MatchMode: string(rule.MatchMode), TargetModelID: rule.TargetModelID, Conditions: conditions})
	}
	return result
}
