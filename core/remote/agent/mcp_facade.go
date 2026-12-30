package agent

import (
	"context"

	"myai/core/mcp"
)

// MCPManagerFacade delegates reload to the Application, which owns the configuration and registry.
type MCPManagerFacade interface {
	ReloadMCP(context.Context) error
}

type mcpStatusReader interface {
	MCPServerStatuses() ([]mcp.ServerStatus, error)
}

type mcpCatalogStatusReader interface {
	MCPCatalogStatuses() ([]mcp.ServerStatus, uint64, error)
}

type mcpDetailReader interface {
	MCPServerDetail(serverName, sessionID, cursor string) (mcp.ServerDetail, error)
}

type mcpManagementFacade interface {
	ManagedMCPServers() ([]mcp.ManagedServer, error)
	TestManagedMCPServer(context.Context, mcp.ManagedServer) (int, error)
	SaveManagedMCPServer(context.Context, mcp.ManagedServer) error
	SetManagedMCPEnabled(context.Context, string, bool) error
	DeleteManagedMCPServer(context.Context, string) error
}
