// Package examples embeds the example OpenAPI specifications and connector
// definitions so that the mock API and the Data Studio app can serve them.
package examples

import "embed"

// FS contains the example files.
//
//go:embed order-management/* deployments/*
var FS embed.FS

// Example describes an embedded example.
type Example struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	OpenAPI     string `json:"openapi"`
	Connector   string `json:"connector"`
}

// List is the example catalog.
var List = []Example{
	{
		ID:          "order-management",
		Name:        "Order Management",
		Description: "Orders, statistics and hourly time series (bearer token, envelope responses).",
		OpenAPI:     "order-management/openapi.yaml",
		Connector:   "order-management/connector.yaml",
	},
	{
		ID:          "deployments",
		Name:        "Deployment Tracker",
		Description: "Services, deployments and incidents (API key header, top-level arrays, unix timestamps, pagination).",
		OpenAPI:     "deployments/openapi.json",
		Connector:   "deployments/connector.yaml",
	},
}
