package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	compactionapi "myai/core/application/chat/compaction/api"
	compactioncommand "myai/core/application/chat/compaction/command"
	compactionport "myai/core/application/chat/compaction/port"
	chatport "myai/core/application/chat/port"
	modelrouteapi "myai/core/application/modelroute/api"
	"myai/core/contextmgr"
	domainmessage "myai/core/domain/message"
	routegroup "myai/core/domain/modelroute"
)

type SessionService struct {
	Sessions    compactionport.SessionLoader
	Models      chatport.ModelProvider
	RouteGroups modelrouteapi.Service
	Compactor   compactionport.SessionCompactor
	Contexts    compactionport.ContextQuery
}

var _ compactionapi.SessionService = SessionService{}

func (s SessionService) Compact(ctx context.Context, command compactioncommand.CompactSession) (contextmgr.Info, error) {
	if s.Sessions == nil {
		return contextmgr.Info{}, errors.New("session manager is nil")
	}
	if s.Models == nil {
		return contextmgr.Info{}, errors.New("llm client is nil")
	}
	if s.Compactor == nil {
		return contextmgr.Info{}, errors.New("session compactor is nil")
	}
	if s.Contexts == nil {
		return contextmgr.Info{}, errors.New("context query is nil")
	}
	sessionID := strings.TrimSpace(command.SessionID)
	if sessionID == "" {
		return contextmgr.Info{}, errors.New("session id is empty")
	}
	current, err := s.Sessions.Load(ctx, sessionID)
	if err != nil {
		return contextmgr.Info{}, err
	}
	modelID := strings.TrimSpace(current.Model)
	if groupID, isGroup := routegroup.ParseSelectionID(modelID); isGroup {
		if s.RouteGroups == nil {
			return contextmgr.Info{}, fmt.Errorf("route group is unavailable: %s", groupID)
		}
		group, err := s.RouteGroups.Get(ctx, groupID)
		if err != nil {
			return contextmgr.Info{}, fmt.Errorf("load route group: %w", err)
		}
		if !group.Enabled {
			return contextmgr.Info{}, fmt.Errorf("route group is disabled: %s", group.Name)
		}
		allowed := make(map[string]bool, len(group.Members))
		for _, memberID := range group.Members {
			allowed[memberID] = true
		}
		for index := len(current.Messages) - 1; index >= 0; index-- {
			message := current.Messages[index]
			if message.Role == domainmessage.RoleAssistant && message.RequestContext != nil && allowed[message.RequestContext.Model] && s.Models.GetModel(message.RequestContext.Model) != nil {
				modelID = message.RequestContext.Model
				break
			}
		}
		if _, stillGroup := routegroup.ParseSelectionID(modelID); stillGroup {
			modelID = ""
			for _, memberID := range group.Members {
				if s.Models.GetModel(memberID) != nil {
					modelID = memberID
					break
				}
			}
		}
	}
	model := s.Models.GetModel(modelID)
	if model == nil {
		return contextmgr.Info{}, fmt.Errorf("model not found: %s", modelID)
	}
	if err := s.Compactor.CompactSession(ctx, current, model); err != nil {
		if errors.Is(err, ErrNotEnoughHistory) {
			return s.Contexts.Info(ctx, current), err
		}
		return contextmgr.Info{}, err
	}
	return s.Contexts.Info(ctx, current), nil
}
