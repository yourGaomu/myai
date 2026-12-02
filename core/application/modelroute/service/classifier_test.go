package service

import (
	"context"
	"strings"
	"testing"

	generationcommand "myai/core/application/chat/generation/command"
	modelroute "myai/core/domain/modelroute"
	domainmessage "myai/core/domain/message"
	modelport "myai/core/port/model"
	"myai/core/session"
)

type classifierModel struct {
	content string
	request modelport.GenerateRequest
}

func (model *classifierModel) Generate(_ context.Context, request modelport.GenerateRequest) (modelport.ChatResult, error) {
	model.request = request
	return modelport.ChatResult{Content: model.content}, nil
}

type classifierRegistry struct{ model modelport.ChatModelPort }

func (registry classifierRegistry) GetModel(string) modelport.ChatModelPort { return registry.model }
func (classifierRegistry) HasModel(string) bool { return true }
func (classifierRegistry) ListModels() []modelport.ModelInfo { return nil }

func TestRouteIntentClassificationIsToolFreeAndUsesKnownCandidate(t *testing.T) {
	model := &classifierModel{content: `{"intent_group":"tests","confidence":0.91}`}
	group := modelroute.Group{
		IntentModelID: "classifier", IntentConfidence: 0.7,
		IntentGroups: []modelroute.IntentGroup{{ID: "tests", Name: "Testing", Description: "Write tests", Examples: []string{"add unit tests"}}},
	}
	current := &session.Session{Messages: []domainmessage.Message{domainmessage.Text(domainmessage.RoleUser, "add tests for routing")}}
	intent, err := (Service{Models: classifierRegistry{model: model}}).ClassifyIntent(context.Background(), group, current)
	if err != nil || intent != "tests" {
		t.Fatalf("intent classification failed: intent=%q err=%v", intent, err)
	}
	if len(model.request.Tools) != 0 || len(model.request.Messages) != 2 || !strings.Contains(model.request.Messages[1].Text(), "add unit tests") {
		t.Fatalf("classifier request was not tool-free or omitted configured examples: %#v", model.request)
	}
}

func TestRouteRulePriorityAndKnownConditions(t *testing.T) {
	current := &session.Session{Messages: []domainmessage.Message{domainmessage.Text(domainmessage.RoleUser, "Fix this screenshot\n\nAttached files:\n<uploaded_file asset_id=\"asset-1\" name=\"screen.png\" content_type=\"image/png\" size=\"10\">\n[User attachment]\n</uploaded_file>")}}
	candidates := []generationcommand.ModelCandidate{{ID: "fast"}, {ID: "vision"}}
	rules := RouteRuleOrder([]modelroute.Rule{
		{ID: "length", Priority: 20, MatchMode: modelroute.RuleMatchAll, TargetModelID: "fast", Conditions: []modelroute.RuleCondition{{Type: modelroute.RuleConditionInputTokensGTE, Value: "1000"}}},
		{ID: "image", Priority: 10, MatchMode: modelroute.RuleMatchAll, TargetModelID: "vision", Conditions: []modelroute.RuleCondition{{Type: modelroute.RuleConditionImage, Value: "true"}}},
	})
	if target, matched := MatchRouteRule(rules, current, candidates, "unknown", false); !matched || target != "vision" {
		t.Fatalf("image rule was not selected after the higher-priority length rule failed: target=%q matched=%v", target, matched)
	}
}
