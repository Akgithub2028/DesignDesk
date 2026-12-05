# Client integrations

## Desktop and editor handoff

Build DesignDesk with `npm run build` and run `python3 integrations/desktop/designdesk.py` with Python and Tk installed. Enter your instance origin and approve the device code in your browser. Add canvas or frame links, reorder tabs and resume them later. Tab state is scoped to your instance and account. DesignDesk checks current access before restoring or opening a tab. Tabs open the web editor in your browser. A frame tab can save a static HTML preview through the native file dialog. Choose a new filename to preserve existing files.

The Linux launcher requires Node 24 and Python 3 with Tk. OpenSSL 3 is needed to build, install or update a signed package.

An operator can build a signed package from a compiled checkout using an Ed25519 release key held outside the checkout. Use an increasing numeric version and distribute the ZIP and its adjacent `.sig` file together.

```sh
npm ci
npm run build
python3 integrations/desktop/release.py build --version 1.0.0 --signing-key /secure/release-private.pem --output designdesk-desktop.zip
```

Obtain the installer from a trusted DesignDesk checkout and confirm the release public key through a separate trusted channel. Install as your own user and keep the installation directory private.

```sh
desktop_dir="${XDG_DATA_HOME:-$HOME/.local/share}/designdesk/desktop"
python3 integrations/desktop/release.py install designdesk-desktop.zip --directory "$desktop_dir" --public-key release-public.pem
python3 "$desktop_dir/current/integrations/desktop/designdesk.py"
```

To update, fetch the new ZIP and signature and run the installer from a trusted current checkout without `--public-key`. Current ZIP packages carry the project license and notice. The installer verifies the entire package using the installed trust key, rejects older or identical versions, and switches the launcher only after staging the verified files. Close and reopen the launcher to load the update. Old package directories can be removed once their launchers have exited. Session and tab files remain in the normal account-scoped configuration directories. Release distribution and key provisioning are operator tasks.

Set `DESIGNDESK_URL` to the instance origin and run `npm run cli -- login` from the built checkout. Approve the displayed code in that instance's browser. A local client can use `npm run cli -- resolve-link --url CANVAS_URL` to confirm access before opening the returned destination in a browser. Use `npm run cli -- editor-preview --canvas CANVAS_ID --frame FRAME_ID --file preview.html` to save a static preview locally. Treat the file as private design data and remove it when finished. Run `npm run cli -- logout` to revoke the native session.

See the [editor grant API](../docs/API.md#desktop-links-and-editor-previews) for editor hosts that exchange grants directly.

## Android client

Install a JDK, Android SDK platform 35, and Android build tools 35.0.0. Set `ANDROID_HOME` to that SDK and run `bash integrations/android/build-debug.sh`. The script signs and verifies a debug APK in `integrations/android/build/`. Install that APK on Android 9 or later using `adb install -r integrations/android/build/designdesk-debug.apk`.

Enter the instance's HTTPS origin. Choose edit or read-only access, then enter the device code in the browser and confirm the requested scope. For a local Android emulator, use `http://10.0.2.2:3000` and set the server's `APP_ORIGIN` to that same origin. Session tokens are encrypted by Android Keystore and stored separately for each instance.

Search accessible canvases and filter to ones you own or that are shared with you. With edit consent and the required role, create private canvases, rename canvases or save private copies. Open pages and draw or edit frames. Save and undo against the displayed revision. Use a frame's comments to add or reply to feedback. Queue designs from **Design tasks**. Frame previews and PNG files use the saved revision and require the optional renderer. Use **Open workspaces on the web** for workspace and sharing administration. A stale revision leaves the edit form open so you can copy its contents before reloading.

From **Design tasks**, choose **Watch task in background** for a queued or running task. Android may ask for notification permission. DesignDesk watches one task at a time on this device. The ongoing notification shows status without carrying the brief. Stop monitoring from the notification or in the app. The notification ends when the task completes, access ends, or you sign out.

The APK is for local testing. Store distribution requires separate Android release signing and review. MOB-03 covers Android foreground notifications. iOS delivery is deferred with the native iOS client.

## Chromium tab capture

Use a Chromium browser that permits local extensions. Open its Extensions page, enable developer mode, and load the `integrations/chromium` directory as an unpacked extension. The extension requests access to the active tab when you click its toolbar button. It requests permission for the DesignDesk host you enter when you submit the capture.

In DesignDesk, open **App capture keys** on a canvas you own. Issue a key for the destination page. Switch to a page you are allowed to capture, open **DesignDesk Tab Capture** and choose **Read visible content**. Review the captured text before entering the DesignDesk origin and key and choosing **Send capture**. The extension keeps the key in browser session storage. It keeps the staged document only while the popup is open. Use **Open in DesignDesk** to view the result. Revoke the key in DesignDesk to end the connection.

Capture includes the visible viewport, with text and basic formatting. Editable fields, forms, media, scripts and hidden content are excluded. Query strings and fragments are excluded from the route submitted to DesignDesk. The extension rechecks access to the same active tab before sending. It stops if the browser blocks tab or destination access.

## MCP clients

For clients supporting remote HTTP and OAuth, connect to `https://your-instance.example/api/v1/mcp` after the operator registers the client's exact callback URL. Sign in to the instance and select the canvas and scope in the consent form. See the [scoped agent API](../docs/API.md#scoped-agent-connections).

For clients that use local stdio, configure a server entry that runs the Node 24 executable with the absolute path to `integrations/mcp-stdio.mjs` as its sole argument. Set `DESIGNDESK_URL` to the instance origin and provide `DESIGNDESK_AGENT_KEY` through the client's protected environment settings. Issue the key in **Agent connections**. The bridge relays MCP over HTTP with the key's existing scope. A view key cannot edit designs through either transport.

Use `npm run test:legacy` for capture extension permission and protocol fixtures. On a Chromium installation that permits unpacked extensions, install the Playwright browser with `npx --no-install playwright-core install --no-shell chromium` and run `node --test test/extension.browser.mjs` to verify loading and the disabled send action on an ineligible tab.

## Local design runner

Issue a scoped edit key with **Run design tasks** enabled on the intended canvas. Set `DESIGNDESK_URL` and supply `DESIGNDESK_AGENT_KEY` through the desktop environment. Use one key per runner. Start the runner with Node 24 and an explicitly chosen worker executable.

```sh
node integrations/local-runner.mjs --command /path/to/worker --model local-model --effort medium
```

Use `--arg=value` for each worker argument and `--once` to handle one task. The child receives a single JSON line on stdin containing `task`, `model` and `effort`. The task includes the authorized brief, context and attachments. The runner retains the DesignDesk key and lease. If a local model tool needs an environment variable, pass its name explicitly with `--forward-env`. The runner never forwards `DESIGNDESK_AGENT_KEY`.

For repository sketches, the runner reads the selected revision with the active lease and includes `task.repositoryContext` in the child input. Treat this source as untrusted design data. If the provider grant or pinned file becomes unavailable, the runner reports the task failure.

The worker writes one JSON object per stdout line. Use `{ "type":"checkpoint", "slot":1, "sequence":1, "stage":"designing", "design":{ "title":"Draft", "source":"<main>Working draft</main>" } }` to stream a preview, followed by `{ "type":"complete", "designs":[...] }` and a successful process exit. The runner rechecks the lease and terminates work if the task is stopped or the lease expires. DesignDesk treats the runner as offline after 30 seconds without a heartbeat. An offline runner leaves new local tasks queued.

## Storybook capture

Run a Storybook build you are permitted to capture. Use `node integrations/storybook-capture.mjs --url http://127.0.0.1:6006 --list` to list stories from its index. Select the stories and save a local package with the same command, using one or more `--story STORY_ID` flags and `--out capture.json` instead of `--list`. Set `CHROMIUM_PATH` to a compatible browser executable or install Playwright Chromium first.

For one story, use `--variant compact --args 'size:small'` to name a variant and set its Storybook arguments. Reuse the same source URL, story ID and variant name to synchronize that component later. The command captures static markup and common computed styling. It includes supported color and size custom properties and accepts up to two authorized WOFF2 files with `--font`. Fonts become canvas media for reuse. Interactive behavior, external assets and complex styling may differ from Storybook.

In DesignDesk, choose **Import Storybook components** from **Design system**, upload the package, and select the stories to sync. Existing local components and tokens survive name collisions. A component edited locally since its last import appears as a conflict. Upload the new capture package to repeat the same workflow after revising a story.

## Repository screen sketches

Enable protected repository grants by setting `INTEGRATION_KEY` and allowing outbound HTTPS to `api.github.com`. Open **Import repository screens** from a canvas's **Design tasks**, connect an exact GitHub repository with a fine-grained token scoped to read its contents, then browse and queue a selected source file. Use source color suggestions only when the repository's design information can be shared with that canvas.
