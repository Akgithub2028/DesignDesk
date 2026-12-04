# Client integrations

## Chromium tab capture

Use a Chromium browser that permits local extensions. Open its Extensions page, enable developer mode, and load the `integrations/chromium` directory as an unpacked extension. The extension requests access to the active tab when you click its toolbar button. It requests permission for the DesignDesk host you enter when you submit the capture.

In DesignDesk, open **App capture keys** on a canvas you own. Issue a key for the destination page. Switch to a page you are allowed to capture, open **DesignDesk Tab Capture** and choose **Read visible content**. Review the captured text before entering the DesignDesk origin and key and choosing **Send capture**. The extension keeps the key in browser session storage. It keeps the staged document only while the popup is open. Use **Open in DesignDesk** to view the result. Revoke the key in DesignDesk to end the connection.

Capture includes the visible viewport, with text and basic formatting. Editable fields, forms, media, scripts and hidden content are excluded. Query strings and fragments are excluded from the route submitted to DesignDesk. The extension rechecks access to the same active tab before sending. It stops if the browser blocks tab or destination access.

## MCP clients

For clients supporting remote HTTP and OAuth, connect to `https://your-instance.example/api/v1/mcp` after the operator registers the client's exact callback URL. Sign in to the instance and select the canvas and scope in the consent form. See the [scoped agent API](../docs/API.md#scoped-agent-connections).

For clients that use local stdio, configure a server entry that runs the Node 24 executable with the absolute path to `integrations/mcp-stdio.mjs` as its sole argument. Set `DESIGNDESK_URL` to the instance origin and provide `DESIGNDESK_AGENT_KEY` through the client's protected environment settings. Issue the key in **Agent connections**. The bridge relays MCP over HTTP with the key's existing scope. A view key cannot edit designs through either transport.

Use `npm test` for permission and protocol fixtures. On a Chromium installation that permits unpacked extensions, install the Playwright browser with `npx --no-install playwright-core install --no-shell chromium` and run `node --test test/extension.browser.mjs` to verify loading and the disabled send action on an ineligible tab.
