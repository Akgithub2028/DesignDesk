package com.designdesk.mobile;

import static com.designdesk.mobile.DesignDeskClient.fields;
import static com.designdesk.mobile.DesignDeskClient.id;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URI;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int SAVE_PNG = 14;
    private static final int NOTIFICATIONS = 15;
    private static final String CANVASES = "canvases/";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private SessionStore sessions;
    private LinearLayout content;
    private TextView notice;
    private DesignDeskClient client;
    private String scope = "";
    private boolean busy;
    private int signInAttempt;
    private byte[] pendingImage;
    private Intent pendingMonitor;
    private String canvasRoute;
    private String canvasTitle;
    private String role;
    private String page;
    private String pageTitle;
    private String ownership = "all";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        sessions = new SessionStore(this);
        showConnect(sessions.lastOrigin());
        if (!sessions.lastOrigin().isEmpty()) connect(sessions.lastOrigin(), null);
    }

    @Override protected void onDestroy() {
        signInAttempt++;
        handler.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        super.onDestroy();
    }

    private void screen(String title) {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(20), dp(28), dp(20), dp(24));
        scroll.addView(content);
        setContentView(scroll);
        TextView heading = label(title);
        heading.setTextSize(29);
        heading.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        notice = label("");
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        notice.setVisibility(View.GONE);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView label(String value) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(16);
        view.setPadding(0, dp(4), 0, dp(4));
        content.addView(view);
        return view;
    }

    private EditText input(String title, String value, int type) {
        TextView label = label(title);
        EditText edit = new EditText(this);
        edit.setId(View.generateViewId());
        label.setLabelFor(edit.getId());
        edit.setInputType(type);
        edit.setText(value);
        content.addView(edit);
        return edit;
    }

    private interface Action { void run() throws Exception; }

    private void button(String text, Action action) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        content.addView(button);
        button.setOnClickListener(view -> {
            if (busy) return;
            try {
                action.run();
            } catch (Exception failure) {
                showError(failure);
            }
        });
    }

    private void message(String text) {
        notice.setText(text);
        notice.setVisibility(text.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void showError(Exception failure) {
        if (failure instanceof DesignDeskClient.ApiError) {
            DesignDeskClient.ApiError error = (DesignDeskClient.ApiError) failure;
            if (error.status == 401 && client != null) {
                stopService(new Intent(this, TaskMonitorService.class));
                URI origin = client.origin;
                sessions.clear(origin);
                client = null;
                showConnect(origin.toString());
                message("The session ended. Sign in again.");
                return;
            }
        }
        message(failure.getMessage() == null ? "DesignDesk could not complete the request." : failure.getMessage());
    }

    private interface Result<T> { void receive(T value) throws Exception; }

    private <T> void run(Callable<T> work, Result<T> result) {
        if (busy) return;
        busy = true;
        message("Working…");
        worker.submit(() -> {
            try {
                T answer = work.call();
                handler.post(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    message("");
                    try {
                        result.receive(answer);
                    } catch (Exception failure) {
                        showError(failure);
                    }
                });
            } catch (Exception failure) {
                handler.post(() -> {
                    if (isDestroyed()) return;
                    busy = false;
                    showError(failure);
                });
            }
        });
    }

    private void showConnect(String origin) {
        screen("DesignDesk");
        EditText instance = input("Instance URL", origin, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        button("Sign in to edit", () -> connect(instance.getText().toString(), "edit"));
        button("Sign in read-only", () -> connect(instance.getText().toString(), "read"));
        button("Resume session", () -> connect(instance.getText().toString(), null));
    }

    private void connect(String address, String requestedScope) {
        run(() -> {
            URI origin = DesignDeskClient.origin(address);
            if (requestedScope == null) {
                String token = sessions.load(origin);
                if (token == null) throw new IOException("No saved session. Choose a sign-in option.");
                DesignDeskClient saved = new DesignDeskClient(origin, token);
                try {
                    return new Object[] {saved, saved.request("session", null)};
                } catch (DesignDeskClient.ApiError error) {
                    if (error.status == 401) sessions.clear(origin);
                    throw error;
                }
            }
            DesignDeskClient unsigned = new DesignDeskClient(origin, null);
            return new Object[] {unsigned, unsigned.request("challenges", fields("scope", requestedScope))};
        }, result -> {
            DesignDeskClient selected = (DesignDeskClient) result[0];
            JSONObject data = (JSONObject) result[1];
            if (requestedScope == null) openLibrary(selected, data.getString("scope"));
            else approve(selected, data, requestedScope);
        });
    }

    private void approve(DesignDeskClient unsigned, JSONObject challenge, String wanted) throws Exception {
        String proof = challenge.getString("proof");
        String code = challenge.getString("code");
        String browser = unsigned.origin + "/native/signin";
        int interval = challenge.getInt("interval");
        int expires = challenge.getInt("expiresIn");
        if (!browser.equals(challenge.getString("verificationUri")) || !proof.matches("[a-f0-9]{64}")
                || !code.matches("[A-F0-9]{10}") || !wanted.equals(challenge.getString("scope"))
                || interval < 1 || interval > 30 || expires < interval || expires > 300) {
            throw new IOException("The instance returned an unsupported sign-in request.");
        }
        int attempt = ++signInAttempt;
        screen("Approve this device");
        label("Enter the code in the browser and approve " + (wanted.equals("edit") ? "editing" : "read-only access") + ".");
        label(code).setTextIsSelectable(true);
        button("Open browser", () -> browse(browser));
        button("Cancel", () -> {
            signInAttempt++;
            showConnect(unsigned.origin.toString());
        });
        poll(unsigned, proof, wanted, interval * 1000L, SystemClock.elapsedRealtime() + expires * 1000L, attempt);
        try {
            browse(browser);
        } catch (ActivityNotFoundException missing) {
            message("No browser is installed. Open the sign-in page on another device that can reach this instance.");
            label(browser).setTextIsSelectable(true);
        }
    }

    private void poll(DesignDeskClient unsigned, String proof, String wanted, long interval, long expires, int attempt) {
        handler.postDelayed(() -> {
            if (attempt != signInAttempt) return;
            if (SystemClock.elapsedRealtime() >= expires) {
                showConnect(unsigned.origin.toString());
                message("The approval expired. Start sign-in again.");
                return;
            }
            run(() -> {
                try {
                    return unsigned.request("exchange", fields("proof", proof));
                } catch (DesignDeskClient.ApiError failure) {
                    if (failure.code.equals("HANDOFF_SLOW_DOWN")) return fields("approvalPending", true);
                    throw failure;
                }
            }, reply -> {
                if (attempt != signInAttempt) return;
                if (reply.optBoolean("approvalPending")) {
                    poll(unsigned, proof, wanted, interval, expires, attempt);
                    return;
                }
                String token = reply.getString("token");
                String granted = reply.getString("scope");
                if (!token.matches("[a-f0-9]{64}") || !wanted.equals(granted)) throw new IOException("Invalid device session.");
                sessions.save(unsigned.origin, token);
                openLibrary(new DesignDeskClient(unsigned.origin, token), granted);
            });
        }, interval);
    }

    private void browse(String url) {
        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
    }

    private void openLibrary(DesignDeskClient selected, String granted) {
        if (!granted.equals("read") && !granted.equals("edit")) {
            throw new IllegalArgumentException("This client requires native read or edit access.");
        }
        client = selected;
        scope = granted;
        library("");
    }

    private void library(String search) {
        canvasRoute = null;
        screen("Canvases");
        label(client.origin.toString() + (scope.equals("read") ? " · Read-only" : ""));
        EditText query = input("Search by title", search, InputType.TYPE_CLASS_TEXT);
        String[] values = {"all", "owned", "shared"};
        Spinner filter = new Spinner(this);
        ArrayAdapter<String> options = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item,
            new String[] {"All canvases", "Owned by me", "Shared with me"});
        options.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        filter.setAdapter(options);
        filter.setSelection(ownership.equals("owned") ? 1 : ownership.equals("shared") ? 2 : 0);
        content.addView(filter);
        button("Search", () -> {
            ownership = values[filter.getSelectedItemPosition()];
            library(query.getText().toString());
        });
        if (scope.equals("edit")) button("New private canvas", () -> canvasTitleForm("canvases", "create", ""));
        button("Open workspaces on the web", () -> browse(client.origin + "/workspace"));
        if (scope.equals("edit")) {
            button("Switch to read-only", () -> run(() -> client.request("read-only", fields()), result ->
                openLibrary(client, result.getString("scope"))));
        }
        button("Sign out", () -> {
            stopService(new Intent(this, TaskMonitorService.class));
            DesignDeskClient previous = client;
            run(() -> {
                try {
                    previous.request("logout", fields());
                    return true;
                } catch (Exception failure) {
                    return false;
                } finally {
                    sessions.clear(previous.origin);
                }
            }, revoked -> {
                client = null;
                showConnect(previous.origin.toString());
                if (!revoked) message("Removed this device's saved session. Server sign-out could not be confirmed.");
            });
        });
        run(() -> client.request("canvases?q=" + Uri.encode(search) + "&ownership=" + ownership, null).getJSONArray("canvases"), canvases -> {
            if (canvases.length() == 0) label("No canvases match your search.");
            for (int index = 0; index < canvases.length(); index++) {
                JSONObject item = canvases.getJSONObject(index);
                String route = CANVASES + id(item);
                button(item.getString("title"), () -> openCanvas(route));
            }
        });
    }

    private void openCanvas(String route) {
        run(() -> {
            JSONObject summary = client.request(route, null).getJSONObject("canvas");
            return new JSONObject[] {summary, client.request(route + "/pages", null)};
        }, response -> {
            canvasRoute = route;
            canvasTitle = response[0].getString("title");
            role = response[0].getString("role");
            screen(canvasTitle);
            button("Back to canvases", () -> library(""));
            button("Open web editor", () -> browse(client.origin + "/canvas/" + id(response[0])));
            if (canEdit()) button("Rename canvas", () -> canvasTitleForm(route, "rename", canvasTitle));
            if (scope.equals("edit")) button("Duplicate as private canvas", () -> {
                JSONObject body = fields("action", "duplicate");
                run(() -> client.request(route, body).getJSONObject("canvas"), duplicate -> openCanvas(CANVASES + id(duplicate)));
            });
            JSONArray pages = response[1].getJSONArray("pages");
            for (int index = 0; index < pages.length(); index++) {
                JSONObject item = pages.getJSONObject(index);
                button(item.getString("title"), () -> showPage(id(item), item.getString("title")));
            }
        });
    }

    private void canvasTitleForm(String route, String action, String previousTitle) {
        boolean creating = action.equals("create");
        screen(creating ? "New private canvas" : "Rename canvas");
        button("Cancel", () -> {
            if (creating) library("");
            else openCanvas(route);
        });
        EditText title = input("Canvas title", previousTitle, InputType.TYPE_CLASS_TEXT);
        button(creating ? "Create canvas" : "Save canvas title", () -> {
            JSONObject body = fields("action", action, "title", title.getText().toString());
            run(() -> client.request(route, body).getJSONObject("canvas"), canvas -> openCanvas(CANVASES + id(canvas)));
        });
    }

    private boolean canEdit() {
        return scope.equals("edit") && (role.equals("owner") || role.equals("edit"));
    }

    private void showPage(String currentPage, String title) {
        page = currentPage;
        pageTitle = title;
        screen(title);
        button("Back to " + canvasTitle, () -> openCanvas(canvasRoute));
        button("Refresh frames", () -> showPage(page, pageTitle));
        button("Design tasks", this::tasks);
        if (canEdit()) {
            button("New frame", () -> editFrame(null, null));
            button("Draw a frame", this::drawFrame);
        }
        run(() -> client.request(canvasRoute + "/frames?page=" + Uri.encode(currentPage), null).getJSONArray("frames"), frames -> {
            if (frames.length() == 0) label("This page has no frames.");
            for (int index = 0; index < frames.length(); index++) {
                JSONObject item = frames.getJSONObject(index);
                button(item.getString("title"), () -> openFrame(id(item)));
            }
        });
    }

    private void openFrame(String frameId) {
        run(() -> client.request(canvasRoute + "/frames/" + frameId, null).getJSONObject("frame"), frame -> editFrame(frame, null));
    }

    private void drawFrame() {
        screen("Draw a frame");
        button("Back to frames", () -> showPage(page, pageTitle));
        label("Drag to set the frame’s position and size, then review its properties.");
        FrameDrawing sketch = new FrameDrawing(this);
        content.addView(sketch, new LinearLayout.LayoutParams(-1, dp(300)));
        button("Use rectangle", () -> {
            JSONObject geometry = sketch.geometry();
            editFrame(null, geometry);
        });
    }

    private void editFrame(JSONObject frame, JSONObject geometry) throws Exception {
        String frameId = frame == null ? null : id(frame);
        screen(frame == null ? "New frame" : frame.getString("title"));
        int textType = InputType.TYPE_CLASS_TEXT;
        int numberType = InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_SIGNED | InputType.TYPE_NUMBER_FLAG_DECIMAL;
        button("Back to frames", () -> showPage(page, pageTitle));
        if (frame != null) {
            button("Comments", () -> comments(frameId));
            button("Preview saved frame", () -> preview(frameId, frame.getInt("revision")));
            button("Download saved PNG", () -> download(frameId, frame.getInt("revision")));
            button("Reload saved frame", () -> openFrame(frameId));
        }
        String source = frame == null ? "" : frame.getString("source");
        if (!canEdit()) {
            label(source).setTextIsSelectable(true);
            return;
        }
        EditText title = input("Title", frame == null ? "" : frame.getString("title"), textType);
        JSONObject size = frame == null ? geometry == null ? new JSONObject() : geometry : frame;
        EditText x = input("X", size.optString("x", "0"), numberType);
        EditText y = input("Y", size.optString("y", "0"), numberType);
        EditText width = input("Width", size.optString("width", "360"), numberType);
        EditText height = input("Height", size.optString("height", "240"), numberType);
        EditText markup = input("HTML source", source, textType | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        Submission submission = new Submission();
        button("Save frame", () -> {
            JSONObject body = fields("action", frame == null ? "create" : "edit",
                "title", title.getText().toString(), "x", number(x), "y", number(y), "width", number(width), "height", number(height),
                "source", markup.getText().toString());
            if (frame == null) body.put("page", page);
            else body.put("frame", frameId).put("revision", frame.getInt("revision"));
            saveFrame(submission.identify(body));
        });
        if (frame != null) {
            button("Undo", () -> saveFrame(submission.identify(fields("action", "undo", "frame", frameId, "revision", frame.getInt("revision")))));
            button("Redo", () -> saveFrame(submission.identify(fields("action", "redo", "frame", frameId, "revision", frame.getInt("revision")))));
        }
    }

    private double number(EditText entry) {
        double value;
        try {
            value = Double.parseDouble(entry.getText().toString().trim());
        } catch (NumberFormatException invalid) {
            throw new IllegalArgumentException("Enter a number for each geometry field.");
        }
        if (!Double.isFinite(value)) throw new IllegalArgumentException("Enter a finite geometry value.");
        return value;
    }

    private void saveFrame(JSONObject request) {
        run(() -> client.request(canvasRoute + "/frames", request).getJSONObject("frame"), frame -> {
            editFrame(frame, null);
            message("Frame saved.");
        });
    }

    private void comments(String frame) {
        screen("Frame comments");
        button("Back to frame", () -> openFrame(frame));
        if (scope.equals("edit") && !role.equals("view")) {
            EditText message = input("Write a comment", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
            button("Post comment", () -> postComment(frame, null, message.getText().toString()));
        }
        run(() -> client.request(canvasRoute + "/comments", null).getJSONArray("comments"), threads -> {
            for (int index = 0; index < threads.length(); index++) {
                JSONObject thread = threads.getJSONObject(index);
                if (!frame.equals(Uri.parse(thread.optString("anchor")).getQueryParameter("frame"))) continue;
                label(thread.getString("author") + " · " + thread.getString("body"));
                JSONArray replies = thread.getJSONArray("replies");
                for (int reply = 0; reply < replies.length(); reply++) {
                    JSONObject item = replies.getJSONObject(reply);
                    label(item.getString("author") + " · " + item.getString("body"));
                }
                if (scope.equals("edit") && !role.equals("view") && !thread.optBoolean("resolved")) {
                    EditText reply = input("Reply", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
                    button("Post reply", () -> postComment(frame, thread.getLong("id"), reply.getText().toString()));
                }
            }
        });
    }

    private void postComment(String frame, Long parent, String text) throws Exception {
        JSONObject body = parent == null
            ? fields("action", "add", "frame", frame, "page", page, "body", text)
            : fields("action", "reply", "thread", parent, "body", text);
        run(() -> client.request(canvasRoute + "/comments", body), ignored -> comments(frame));
    }

    private void tasks() {
        screen("Design tasks");
        button("Back to frames", () -> showPage(page, pageTitle));
        button("Refresh tasks", this::tasks);
        button("Stop background status", () -> {
            stopService(new Intent(this, TaskMonitorService.class));
            message("Background status stopped.");
        });
        if (canEdit()) {
            EditText brief = input("Design brief", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
            Submission submission = new Submission();
            button("Queue one draft", () -> {
                String text = brief.getText().toString().trim();
                JSONObject request = submission.identify(fields("action", "queue", "page", page, "brief", text, "drafts", 1));
                run(() -> client.request(canvasRoute + "/tasks", request), ignored -> tasks());
            });
        }
        run(() -> client.request(canvasRoute + "/tasks", null).getJSONArray("tasks"), tasks -> {
            if (tasks.length() == 0) label("No tasks have been queued.");
            for (int index = 0; index < tasks.length(); index++) {
                JSONObject task = tasks.getJSONObject(index);
                String state = task.getString("state");
                label(state + " · " + task.getString("brief"));
                if (state.equals("queued") || state.equals("running")) {
                    button("Watch task in background", () -> watch(id(task)));
                }
            }
        });
    }

    private void watch(String task) {
        Intent monitor = TaskMonitorService.watch(this, client.origin, canvasRoute, task);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            pendingMonitor = monitor;
            requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, NOTIFICATIONS);
            return;
        }
        beginMonitoring(monitor);
    }

    private void beginMonitoring(Intent monitor) {
        if (!getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()) {
            message("Enable DesignDesk notifications in Android settings to watch this task.");
            return;
        }
        startForegroundService(monitor);
        message("Requested background status. Check your notifications.");
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != NOTIFICATIONS) return;
        Intent monitor = pendingMonitor;
        pendingMonitor = null;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED && monitor != null && client != null) {
            beginMonitoring(monitor);
        } else {
            message("Notification permission is required to watch a task in the background.");
        }
    }

    private static final class Submission {
        private final java.util.Map<String, String> ids = new java.util.HashMap<>();

        JSONObject identify(JSONObject payload) throws Exception {
            String requestId = ids.computeIfAbsent(payload.toString(), ignored -> UUID.randomUUID().toString());
            return payload.put("requestId", requestId);
        }
    }

    private String imageRoute(String frame, int revision) {
        return canvasRoute + "/frames/" + frame + "/png?revision=" + revision;
    }

    private void preview(String frame, int revision) {
        String route = imageRoute(frame, revision);
        run(() -> {
            byte[] bytes = client.png(route);
            Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bitmap == null) throw new IOException("The saved image could not be decoded.");
            return bitmap;
        }, bitmap -> {
            screen("Saved frame preview");
            button("Back to frame", () -> openFrame(frame));
            ImageView image = new ImageView(this);
            image.setContentDescription("Saved frame revision " + revision);
            image.setAdjustViewBounds(true);
            image.setImageBitmap(bitmap);
            content.addView(image, new LinearLayout.LayoutParams(-1, -2));
        });
    }

    private void download(String frame, int revision) {
        String route = imageRoute(frame, revision);
        run(() -> client.png(route), bytes -> {
            pendingImage = bytes;
            Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            save.setType("image/png");
            save.addCategory(Intent.CATEGORY_OPENABLE);
            save.putExtra(Intent.EXTRA_TITLE, "designdesk-frame.png");
            startActivityForResult(save, SAVE_PNG);
        });
    }

    @Override protected void onActivityResult(int requestCode, int result, Intent data) {
        super.onActivityResult(requestCode, result, data);
        if (requestCode != SAVE_PNG) return;
        byte[] image = pendingImage;
        pendingImage = null;
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        if (image == null) {
            message("The download expired. Request the PNG again.");
            return;
        }
        run(() -> {
            try (OutputStream file = getContentResolver().openOutputStream(data.getData())) {
                if (file == null) throw new IOException("Could not open the selected file.");
                file.write(image);
            }
            return true;
        }, ignored -> message("PNG saved."));
    }
}
