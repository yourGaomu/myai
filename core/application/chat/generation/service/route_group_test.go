package service

import (
	"context"
	"errors"
	"net/http"
	"testing"

	generationcommand "myai/core/application/chat/generation/command"
	chatport "myai/core/application/chat/port"
	routegroupapi "myai/core/application/modelroute/api"
	domainmessage "myai/core/domain/message"
	modelroute "myai/core/domain/modelroute"
	"myai/core/llm"
	modelport "myai/core/port/model"
	"myai/core/session"
)

type routeModelFunc func(context.Context, modelport.GenerateRequest) (modelport.ChatResult, error)

func (f routeModelFunc) Generate(ctx context.Context, request modelport.GenerateRequest) (modelport.ChatResult, error) {
	return f(ctx, request)
}

func TestRouteGroupFallbackRecordsActualModel(t *testing.T) {
	primaryCalls, fallbackCalls := 0, 0
	primary := routeModelFunc(func(context.Context, modelport.GenerateRequest) (modelport.ChatResult, error) {
		primaryCalls++
		return modelport.ChatResult{}, &llm.RequestError{StatusCode: http.StatusTooManyRequests}
	})
	fallback := routeModelFunc(func(context.Context, modelport.GenerateRequest) (modelport.ChatResult, error) {
		fallbackCalls++
		return modelport.ChatResult{Content: "answered by fallback"}, nil
	})
	result, err := (AgentLoopService{Contexts: pendingContextProvider{}}).Run(context.Background(), generationcommand.Run{
		Model: primary, EffectiveModelID: "primary", EnableRouteFallback: true,
		RouteCandidates: []generationcommand.ModelCandidate{
			{ID: "primary", Model: primary}, {ID: "fallback", Model: fallback},
		},
		Session: &session.Session{ID: "session", Messages: []domainmessage.Message{domainmessage.Text(domainmessage.RoleUser, "hello")}},
	})
	if err != nil {
		t.Fatalf("route fallback failed: %v", err)
	}
	if primaryCalls != 1 || fallbackCalls != 1 || result.Content != "answered by fallback" {
		t.Fatalf("unexpected route sequence: primary=%d fallback=%d result=%q", primaryCalls, fallbackCalls, result.Content)
	}
	if result.Message == nil || result.Message.RequestContext == nil || result.Message.RequestContext.Model != "fallback" {
		t.Fatalf("request context did not record effective model: %+v", result.Message)
	}
}

func TestRouteGroupDoesNotFallbackAfterVisibleOutput(t *testing.T) {
	fallbackCalls := 0
	primary := routeModelFunc(func(_ context.Context, request modelport.GenerateRequest) (modelport.ChatResult, error) {
		request.Stream.OnAnswer("partial output")
		return modelport.ChatResult{}, &llm.RequestError{StatusCode: http.StatusTooManyRequests}
	})
	fallback := routeModelFunc(func(context.Context, modelport.GenerateRequest) (modelport.ChatResult, error) {
		fallbackCalls++
		return modelport.ChatResult{Content: "must not be concatenated"}, nil
	})
	var visible string
	_, err := (AgentLoopService{Contexts: pendingContextProvider{}}).Run(context.Background(), generationcommand.Run{
		Model: primary, EffectiveModelID: "primary", EnableRouteFallback: true,
		RouteCandidates: []generationcommand.ModelCandidate{
			{ID: "primary", Model: primary}, {ID: "fallback", Model: fallback},
		},
		Session: &session.Session{ID: "session", Messages: []domainmessage.Message{domainmessage.Text(domainmessage.RoleUser, "hello")}},
		Stream:  modelport.ChatStreamHandler{OnAnswer: func(text string) { visible += text }},
	})
	if err == nil || fallbackCalls != 0 || visible != "partial output" {
		t.Fatalf("fallback crossed a visible-output boundary: err=%v fallback=%d visible=%q", err, fallbackCalls, visible)
	}
}

type stagedRouteModels map[string]modelport.ChatModelPort

func (models stagedRouteModels) GetModel(id string) modelport.ChatModelPort { return models[id] }

type stagedRouteMetadata map[string]modelport.ModelInfo

func (metadata stagedRouteMetadata) GetModelInfo(id string) (modelport.ModelInfo, bool) {
	info, ok := metadata[id]
	return info, ok
}

type stagedRouteGroups struct{ group modelroute.Group }

func (groups stagedRouteGroups) List(context.Context) ([]modelroute.Group, error) {
	return []modelroute.Group{groups.group}, nil
}
func (groups stagedRouteGroups) Get(_ context.Context, id string) (modelroute.Group, error) {
	if id != groups.group.ID {
		return modelroute.Group{}, errors.New("route group not found")
	}
	return groups.group, nil
}
func (groups stagedRouteGroups) Save(context.Context, modelroute.Group) (modelroute.Group, error) {
	return groups.group, nil
}
func (groups stagedRouteGroups) Delete(context.Context, string) error { return nil }
func (groups stagedRouteGroups) IsModelReferenced(context.Context, string) (bool, error) {
	return false, nil
}

var _ routegroupapi.Service = stagedRouteGroups{}
var _ chatport.ModelProvider = stagedRouteModels{}

func TestStagedRouteSelectsRoleModelsAndKeepsSuccessfulRoleFallback(t *testing.T) {
	ids := []string{"planner", "planner-backup", "executor", "executor-backup", "chat"}
	models := make(stagedRouteModels, len(ids))
	metadata := make(stagedRouteMetadata, len(ids))
	for _, id := range ids {
		models[id] = routeModelFunc(func(context.Context, modelport.GenerateRequest) (modelport.ChatResult, error) {
			return modelport.ChatResult{}, nil
		})
		metadata[id] = modelport.ModelInfo{ID: id, Enabled: true}
	}
	group := modelroute.Group{
		ID: "staged", Name: "Staged", Enabled: true, Strategy: modelroute.StrategyStaged,
		FallbackEnabled: true, Members: ids,
		PlannerModelID: "planner", PlannerFallbacks: []string{"planner-backup"},
		ExecutorModelID: "executor", ExecutorFallbacks: []string{"executor-backup"},
	}
	current := &session.Session{ID: "session", Model: group.SelectionID(), Messages: []domainmessage.Message{
		domainmessage.Text(domainmessage.RoleUser, "plan this"),
	}}
	previous := domainmessage.Assistant("worked", "", nil)
	previous.RequestContext = &domainmessage.RequestContext{Model: "planner-backup"}
	current.Messages = append(current.Messages, previous)
	current.Messages = append(current.Messages, domainmessage.Text(domainmessage.RoleUser, "continue planning"))
	service := AssistantGenerationService{Models: models, ModelMetadata: metadata, RouteGroups: stagedRouteGroups{group: group}}
	_, planner, _, err := service.resolveModels(context.Background(), current, modelroute.RolePlanner, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(planner) != 2 || planner[0].ID != "planner-backup" || planner[1].ID != "planner" {
		t.Fatalf("planner did not resume its last successful role member: %#v", planner)
	}
	_, executor, _, err := service.resolveModels(context.Background(), current, modelroute.RoleExecutor, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(executor) != 2 || executor[0].ID != "executor" || executor[1].ID != "executor-backup" {
		t.Fatalf("executor candidates crossed role boundaries: %#v", executor)
	}
	_, chat, _, err := service.resolveModels(context.Background(), current, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(chat) == 0 || chat[0].ID != "planner" {
		t.Fatalf("ordinary chat did not use the group's normal order: %#v", chat)
	}
}
