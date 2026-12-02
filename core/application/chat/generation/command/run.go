package command

import (
	generation "myai/core/domain/generation"
	routegroup "myai/core/domain/modelroute"
	modelport "myai/core/port/model"
	"myai/core/session"
)

type Run struct {
	Model               modelport.ChatModelPort
	EffectiveModelID    string
	RouteCandidates     []ModelCandidate
	EnableRouteFallback bool
	RouteCandidateIndex int
	RouteFallbacks      int
	RouteRole           routegroup.Role
	IsRouteGroup        bool
	RouteIntentAllowed  bool
	Session             *session.Session
	Stream              modelport.ChatStreamHandler
	RequestID           string
	ForceChatMode       bool
	Internal            bool
	ModelWindowTokens   int
	Settings            generation.ResolvedSettings
	EnvironmentContext  string
}

type ModelCandidate struct {
	ID              string
	Model           modelport.ChatModelPort
	WindowTokens    int
	DefaultSettings generation.Settings
}
