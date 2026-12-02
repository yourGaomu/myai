package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	compactionresult "myai/core/application/chat/compaction/result"
	chatcontextservice "myai/core/application/chat/context/service"
	generationapi "myai/core/application/chat/generation/api"
	generationcommand "myai/core/application/chat/generation/command"
	generationport "myai/core/application/chat/generation/port"
	generationresult "myai/core/application/chat/generation/result"
	chatport "myai/core/application/chat/port"
	routegroupapi "myai/core/application/modelroute/api"
	routegroupservice "myai/core/application/modelroute/service"
	"myai/core/contextmgr"
	generation "myai/core/domain/generation"
	domainmessage "myai/core/domain/message"
	routegroup "myai/core/domain/modelroute"
	modelport "myai/core/port/model"
	"myai/core/session"
)

type AssistantGenerationService struct {
	// 该服务编排一次完整回答：解析模型、构建运行时指令、压缩上下文、运行 Agent Loop、提交结果。
	Models            chatport.ModelProvider
	ModelMetadata     modelport.MetadataProvider
	RouteGroups       routegroupapi.Service
	Contexts          generationport.ContextProvider
	Compactor         generationport.AutoCompactor
	AgentRunner       generationapi.AgentRunner
	ResponseCommitter generationapi.ResponseCommitter
	Persistence       generationport.Persistence
	OnCompactError    func(error)
}

var _ generationapi.Generator = AssistantGenerationService{}

func (s AssistantGenerationService) Generate(ctx context.Context, command generationcommand.AssistantGeneration) (generationresult.GenerationResponse, error) {
	if command.Session == nil {
		return generationresult.GenerationResponse{}, fmt.Errorf("session is nil")
	}
	if s.Models == nil {
		return generationresult.GenerationResponse{}, fmt.Errorf("model provider is nil")
	}
	if s.AgentRunner == nil {
		return generationresult.GenerationResponse{}, fmt.Errorf("agent runner is nil")
	}
	if s.ResponseCommitter == nil {
		return generationresult.GenerationResponse{}, fmt.Errorf("response committer is nil")
	}

	command.Session = session.Clone(command.Session)
	model, candidates, fallback, err := s.resolveModels(ctx, command.Session, command.RouteRole, command.RouteIntentAllowed)
	if err != nil {
		return generationresult.GenerationResponse{}, err
	}
	settings, err := s.resolveGenerationSettings(candidates[0].ID, command.Session)
	if err != nil {
		return generationresult.GenerationResponse{}, err
	}
	compactInfo := compactionresult.CompactInfo{}
	if s.Compactor != nil {
		// Runtime instructions already live in Session.Messages before the user message.
		info, err := s.Compactor.CompactIfNeeded(ctx, command.Session, model)
		if err != nil {
			if s.OnCompactError != nil {
				s.OnCompactError(err)
			}
		} else {
			compactInfo = info
		}
	}
	modelWindowTokens := candidates[0].WindowTokens
	result, err := s.AgentRunner.Run(ctx, generationcommand.Run{
		Model: model, EffectiveModelID: candidates[0].ID, RouteCandidates: candidates,
		EnableRouteFallback: fallback, RouteRole: command.RouteRole,
		IsRouteGroup:       strings.HasPrefix(strings.TrimSpace(command.Session.Model), routegroup.SelectionPrefix),
		RouteIntentAllowed: command.RouteIntentAllowed,
		Session:            command.Session, Stream: command.Stream,
		RequestID: command.RequestID, ForceChatMode: command.ForceChatMode, Internal: command.Internal, ModelWindowTokens: modelWindowTokens,
		Settings: settings,
	})
	if err != nil {
		return generationresult.GenerationResponse{}, err
	}
	// Preserve the completed answer in memory before accepting its durable write.
	commitResult, err := s.ResponseCommitter.Commit(generationcommand.Commit{
		Session: command.Session, LatestInput: command.LatestInput, Result: result, CapturePlan: command.CapturePlan,
		Internal: command.Internal,
	})
	if err != nil && commitResult.Session == nil {
		return generationresult.GenerationResponse{SessionID: command.Session.ID, Result: result}, err
	}
	if commitResult.Session != nil {
		command.Session = commitResult.Session
	}
	var messageID string
	if committed := commitResult.AssistantMessage; committed != nil && !command.Internal {
		// Persist the exact message assigned by the transcript store. The
		// result's display reasoning can include several earlier samples.
		persistedResult := result
		persistedResult.Message = committed
		if durable, ok := s.Persistence.(generationport.DurablePersistence); ok {
			if persistErr := durable.AcceptAssistant(ctx, command.Session, persistedResult); persistErr != nil {
				if discard, ok := s.ResponseCommitter.(interface {
					DiscardRequestMetadata(*session.Session, domainmessage.Message)
				}); ok {
					discard.DiscardRequestMetadata(command.Session, *committed)
				}
				err = errors.Join(err, fmt.Errorf("accept assistant persistence: %w", persistErr))
			}
		} else if s.Persistence != nil {
			s.Persistence.PersistAssistant(command.Session, persistedResult)
		}
		if err == nil {
			messageID = committed.AssistantReplyRecordID()
		}
	}
	return generationresult.GenerationResponse{
		SessionID: command.Session.ID, MessageID: messageID, Result: result, Context: s.contextInfo(command.Session),
		Compact: compactInfo, Plan: commitResult.Plan,
	}, err
}

func (s AssistantGenerationService) resolveModels(ctx context.Context, current *session.Session, role routegroup.Role, allowIntent bool) (modelport.ChatModelPort, []generationcommand.ModelCandidate, bool, error) {
	selectionID := strings.TrimSpace(current.Model)
	if groupID, isGroup := routegroup.ParseSelectionID(selectionID); isGroup {
		if s.RouteGroups == nil {
			return nil, nil, false, fmt.Errorf("%w: route group not found: %s", routegroup.ErrRouteConfiguration, groupID)
		}
		group, err := s.RouteGroups.Get(ctx, groupID)
		if err != nil {
			return nil, nil, false, fmt.Errorf("%w: load route group %s: %w", routegroup.ErrRouteConfiguration, groupID, err)
		}
		if !group.Enabled {
			return nil, nil, false, fmt.Errorf("%w: route group is disabled: %s", routegroup.ErrRouteConfiguration, group.Name)
		}
		needsImage := latestUserTurnHasImage(current)
		memberOrder := append([]string(nil), group.Members...)
		if group.Strategy == routegroup.StrategyStaged && role != "" {
			var primary string
			var backups []string
			switch role {
			case routegroup.RolePlanner:
				primary, backups = group.PlannerModelID, group.PlannerFallbacks
			case routegroup.RoleExecutor:
				primary, backups = group.ExecutorModelID, group.ExecutorFallbacks
			default:
				return nil, nil, false, fmt.Errorf("%w: unsupported staged route role: %s", routegroup.ErrRouteConfiguration, role)
			}
			memberOrder = append([]string{primary}, backups...)
		}
		candidates := make([]generationcommand.ModelCandidate, 0, len(memberOrder))
		seenMembers := make(map[string]bool, len(memberOrder))
		for _, memberID := range memberOrder {
			if seenMembers[memberID] {
				continue
			}
			seenMembers[memberID] = true
			model := s.Models.GetModel(memberID)
			if model == nil {
				continue
			}
			info := modelport.ModelInfo{ID: memberID, Enabled: true}
			if s.ModelMetadata != nil {
				if found, ok := s.ModelMetadata.GetModelInfo(memberID); ok {
					info = found
				}
			}
			if !info.Enabled {
				continue
			}
			if needsImage && !modelSupportsImages(model) {
				continue
			}
			candidates = append(candidates, generationcommand.ModelCandidate{
				ID: memberID, Model: model, WindowTokens: info.ContextWindowTokens,
				DefaultSettings: generation.Clone(info.DefaultGenerationSettings),
			})
		}
		if len(candidates) == 0 {
			if needsImage {
				return nil, nil, false, fmt.Errorf("%w: route group %s has no enabled image-capable model", routegroup.ErrRouteConfiguration, group.Name)
			}
			return nil, nil, false, fmt.Errorf("%w: route group %s has no enabled model", routegroup.ErrRouteConfiguration, group.Name)
		}
		orderedRules := routegroupservice.RouteRuleOrder(group.Rules)
		stagedRole := group.Strategy == routegroup.StrategyStaged && role != ""
		allowRules := !stagedRole && role != routegroup.RoleExecutor
		intent, hasIntent := "unknown", false
		if allowRules && allowIntent && routegroupservice.RouteRulesMayNeedIntent(orderedRules, current, candidates) {
			hasIntent = true
			if classifier, ok := s.RouteGroups.(interface {
				ClassifyIntent(context.Context, routegroup.Group, *session.Session) (string, error)
			}); ok {
				intent, _ = classifier.ClassifyIntent(ctx, group, current)
			}
		}
		matchedRule := false
		if targetID, matched := routegroupservice.MatchRouteRule(orderedRules, current, candidates, intent, hasIntent); matched && allowRules {
			candidates, matchedRule = promoteCandidate(candidates, targetID)
		}
		stickyRole := role == routegroup.RoleExecutor || stagedRole && group.FallbackEnabled
		if !matchedRule && (group.Strategy == routegroup.StrategySessionPreferred || stickyRole) {
			if sticky := lastSuccessfulGroupMember(current, memberOrder); sticky != "" {
				candidates, _ = promoteCandidate(candidates, sticky)
			}
		}
		return candidates[0].Model, candidates, group.FallbackEnabled, nil
	}
	model := s.Models.GetModel(selectionID)
	if model == nil {
		return nil, nil, false, fmt.Errorf("model not found: %s", selectionID)
	}
	info := modelport.ModelInfo{ID: selectionID, Enabled: true}
	if s.ModelMetadata != nil {
		if found, ok := s.ModelMetadata.GetModelInfo(selectionID); ok {
			info = found
		}
	}
	return model, []generationcommand.ModelCandidate{{ID: selectionID, Model: model, WindowTokens: info.ContextWindowTokens, DefaultSettings: generation.Clone(info.DefaultGenerationSettings)}}, false, nil
}

func promoteCandidate(candidates []generationcommand.ModelCandidate, modelID string) ([]generationcommand.ModelCandidate, bool) {
	for index := range candidates {
		if candidates[index].ID != modelID {
			continue
		}
		if index == 0 {
			return candidates, true
		}
		promoted := make([]generationcommand.ModelCandidate, 0, len(candidates))
		promoted = append(promoted, candidates[index])
		promoted = append(promoted, candidates[:index]...)
		promoted = append(promoted, candidates[index+1:]...)
		return promoted, true
	}
	return candidates, false
}

func latestUserTurnHasImage(current *session.Session) bool {
	if current == nil {
		return false
	}
	index := contextmgr.LatestUserInputIndex(current.Messages)
	if index < 0 || index >= len(current.Messages) {
		return false
	}
	refs, _ := parseAttachmentTail(current.Messages[index].Text())
	for _, ref := range refs {
		if ref.imageHint {
			return true
		}
	}
	return false
}

func modelSupportsImages(model modelport.ChatModelPort) bool {
	support, ok := model.(modelport.ImageInputSupport)
	return ok && support.SupportsImageInput()
}

func lastSuccessfulGroupMember(current *session.Session, members []string) string {
	allowed := make(map[string]struct{}, len(members))
	for _, member := range members {
		allowed[member] = struct{}{}
	}
	if current == nil {
		return ""
	}
	for index := len(current.Messages) - 1; index >= 0; index-- {
		message := current.Messages[index]
		if message.Role != domainmessage.RoleAssistant || message.RequestContext == nil {
			continue
		}
		if _, ok := allowed[message.RequestContext.Model]; ok {
			return message.RequestContext.Model
		}
	}
	return ""
}

func (s AssistantGenerationService) resolveGenerationSettings(modelID string, current *session.Session) (generation.ResolvedSettings, error) {
	modelDefaults := generation.Settings{}
	if s.ModelMetadata != nil {
		info, ok := s.ModelMetadata.GetModelInfo(modelID)
		if !ok {
			return generation.ResolvedSettings{}, fmt.Errorf("model metadata not found: %s", modelID)
		}
		modelDefaults = info.DefaultGenerationSettings
	}
	return generation.Resolve(modelDefaults, current.GenerationSettings)
}

func (s AssistantGenerationService) contextInfo(current *session.Session) contextmgr.Info {
	return chatcontextservice.QueryService{Contexts: s.Contexts}.Info(context.Background(), current)
}
