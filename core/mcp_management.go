package core

import (
	"context"
	"errors"
	"fmt"

	appconfig "myai/core/config"
	"myai/core/mcp"
)

func (app *Application) ManagedMCPServers() ([]mcp.ManagedServer, error) {
	if app == nil || app.mcpManagedStore == nil {
		return nil, errors.New("managed MCP configuration is unavailable")
	}
	return app.mcpManagedStore.List()
}

func (app *Application) TestManagedMCPServer(ctx context.Context, server mcp.ManagedServer) (int, error) {
	if app == nil || app.mcpWorkspace == "" {
		return 0, errors.New("MCP manager is not configured")
	}
	config := server.ServerConfig()
	config.TrustWorkspace = app.mcpWorkspace
	return mcp.TestHTTPServer(ctx, config)
}

func (app *Application) SaveManagedMCPServer(ctx context.Context, server mcp.ManagedServer) error {
	if app == nil || app.mcpManager == nil || app.mcpManagedStore == nil {
		return errors.New("managed MCP configuration is unavailable")
	}
	app.mcpManagedMu.Lock()
	defer app.mcpManagedMu.Unlock()
	if err := app.rejectManagedMCPNameConflict(server.Name); err != nil {
		return err
	}
	previous, err := app.mcpManagedStore.List()
	if err != nil {
		return err
	}
	var old *mcp.ManagedServer
	for index := range previous {
		if previous[index].Name == server.Name {
			copy := previous[index]
			old = &copy
			break
		}
	}
	if err := app.mcpManagedStore.Upsert(server); err != nil {
		return err
	}
	if err := app.ReloadMCP(ctx); err != nil {
		app.restoreManagedMCP(old, server.Name)
		return fmt.Errorf("MCP configuration could not be activated: %w", err)
	}
	return nil
}

func (app *Application) SetManagedMCPEnabled(ctx context.Context, name string, enabled bool) error {
	if app == nil || app.mcpManager == nil || app.mcpManagedStore == nil {
		return errors.New("managed MCP configuration is unavailable")
	}
	app.mcpManagedMu.Lock()
	defer app.mcpManagedMu.Unlock()
	previous, err := app.mcpManagedStore.List()
	if err != nil {
		return err
	}
	var old *mcp.ManagedServer
	for index := range previous {
		if previous[index].Name == name {
			copy := previous[index]
			old = &copy
			break
		}
	}
	if old == nil {
		return errors.New("managed MCP server was not found")
	}
	if err := app.mcpManagedStore.SetEnabled(name, enabled); err != nil {
		return err
	}
	if err := app.ReloadMCP(ctx); err != nil {
		app.restoreManagedMCP(old, name)
		return fmt.Errorf("MCP configuration could not be activated: %w", err)
	}
	return nil
}

func (app *Application) DeleteManagedMCPServer(ctx context.Context, name string) error {
	if app == nil || app.mcpManager == nil || app.mcpManagedStore == nil {
		return errors.New("managed MCP configuration is unavailable")
	}
	app.mcpManagedMu.Lock()
	defer app.mcpManagedMu.Unlock()
	previous, err := app.mcpManagedStore.List()
	if err != nil {
		return err
	}
	var old *mcp.ManagedServer
	for index := range previous {
		if previous[index].Name == name {
			copy := previous[index]
			old = &copy
			break
		}
	}
	if old == nil {
		return errors.New("managed MCP server was not found")
	}
	if err := app.mcpManagedStore.Delete(name); err != nil {
		return err
	}
	if err := app.ReloadMCP(ctx); err != nil {
		app.restoreManagedMCP(old, name)
		return fmt.Errorf("MCP configuration could not be activated: %w", err)
	}
	return nil
}

func (app *Application) rejectManagedMCPNameConflict(name string) error {
	properties, err := (appconfig.ViperLoader{ConfigFile: app.configPath}).LoadMCP()
	if err != nil {
		return err
	}
	for _, configured := range properties.Servers {
		if configured.Name == name {
			return errors.New("MCP name is already reserved by application configuration")
		}
	}
	return nil
}

func (app *Application) restoreManagedMCP(previous *mcp.ManagedServer, name string) {
	if previous == nil {
		_ = app.mcpManagedStore.Delete(name)
		return
	}
	_ = app.mcpManagedStore.Upsert(*previous)
}
