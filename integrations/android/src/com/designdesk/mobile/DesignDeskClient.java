package com.designdesk.mobile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import org.json.JSONException;
import org.json.JSONObject;

final class DesignDeskClient {
    private static final int MAX_JSON = 4 * 1024 * 1024;
    private static final int MAX_IMAGE = 18 * 1024 * 1024;
    private static final byte[] PNG_SIGNATURE = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};

    final URI origin;
    final String token;

    DesignDeskClient(URI origin, String token) {
        this.origin = origin;
        this.token = token;
    }

    static URI origin(String input) throws Exception {
        URI uri;
        try {
            uri = new URI(input.trim());
        } catch (URISyntaxException invalid) {
            throw invalidOrigin();
        }
        String host = uri.getHost();
        String scheme = uri.getScheme();
        boolean local = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host);
        if (host == null || uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                || !(uri.getRawPath().isEmpty() || uri.getRawPath().equals("/"))
                || !("https".equalsIgnoreCase(scheme) || (local && "http".equalsIgnoreCase(scheme)))
                || uri.getPort() == 0 || uri.getPort() > 65535) {
            throw invalidOrigin();
        }
        String protocol = scheme.toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        if (("https".equals(protocol) && port == 443) || ("http".equals(protocol) && port == 80)) port = -1;
        return new URI(protocol, null, host.toLowerCase(Locale.ROOT), port, null, null, null);
    }

    private static IllegalArgumentException invalidOrigin() {
        return new IllegalArgumentException("Enter an HTTPS instance, or an HTTP address on this device or emulator.");
    }

    static String id(JSONObject record) throws JSONException {
        String id = record.getString("id");
        if (!id.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}")) {
            throw new JSONException("The instance returned an invalid identifier.");
        }
        return id;
    }

    static JSONObject fields(Object... pairs) throws JSONException {
        JSONObject data = new JSONObject();
        for (int index = 0; index < pairs.length; index += 2) {
            data.put((String) pairs[index], pairs[index + 1]);
        }
        return data;
    }

    JSONObject request(String path, JSONObject body) throws Exception {
        HttpURLConnection connection = open(path, body);
        try {
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) throw error(connection, status);
            String mime = connection.getContentType();
            if (mime == null || !mime.startsWith("application/json")) {
                throw new IOException("This instance does not support the native API.");
            }
            JSONObject response = new JSONObject(new String(read(connection.getInputStream(), MAX_JSON), StandardCharsets.UTF_8));
            if (status == 202) response.put("approvalPending", true);
            return response;
        } finally {
            connection.disconnect();
        }
    }

    byte[] png(String path) throws Exception {
        HttpURLConnection connection = open(path, null);
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw error(connection, status);
            if (!"image/png".equals(connection.getContentType())) throw new IOException("The instance did not return a PNG.");
            byte[] image = read(connection.getInputStream(), MAX_IMAGE);
            if (image.length < 45 || !Arrays.equals(Arrays.copyOf(image, PNG_SIGNATURE.length), PNG_SIGNATURE)) {
                throw new IOException("The downloaded PNG is incomplete.");
            }
            return image;
        } finally {
            connection.disconnect();
        }
    }

    private HttpURLConnection open(String path, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(origin + "/api/v1/native/" + path).toURL().openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(16000);
        if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
        if (body == null) return connection;
        try {
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            connection.setRequestProperty("Content-Type", "application/json");
            try (OutputStream output = connection.getOutputStream()) {
                output.write(bytes);
            }
            return connection;
        } catch (IOException failure) {
            connection.disconnect();
            throw failure;
        }
    }

    private static ApiError error(HttpURLConnection connection, int status) {
        try {
            JSONObject payload = new JSONObject(new String(read(connection.getErrorStream(), 8192), StandardCharsets.UTF_8));
            JSONObject error = payload.getJSONObject("error");
            return new ApiError(status, error.getString("code"), error.getString("message"));
        } catch (IOException | JSONException ignored) {
            return new ApiError(status, "", "The instance returned HTTP " + status + ".");
        }
    }

    private static byte[] read(InputStream input, int maxBytes) throws IOException {
        if (input == null) throw new IOException("The instance returned no response body.");
        try (InputStream source = input; ByteArrayOutputStream result = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int count; (count = source.read(buffer)) != -1; ) {
                if (result.size() + count > maxBytes) throw new IOException("The response exceeds the supported size.");
                result.write(buffer, 0, count);
            }
            return result.toByteArray();
        }
    }

    static final class ApiError extends IOException {
        final int status;
        final String code;

        ApiError(int status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }
}
