package com.designdesk.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.MotionEvent;
import android.view.View;
import org.json.JSONObject;

final class FrameDrawing extends View {
    private final RectF rectangle = new RectF();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float startX;
    private float startY;

    FrameDrawing(Context context) {
        super(context);
        setBackgroundColor(0xffeff3f5);
        setContentDescription("Frame drawing area");
    }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(0x40346578);
        canvas.drawRect(rectangle, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(2);
        paint.setColor(0xff214c5e);
        canvas.drawRect(rectangle, paint);
    }

    @Override public boolean onTouchEvent(MotionEvent event) {
        float x = Math.max(0, Math.min(getWidth(), event.getX()));
        float y = Math.max(0, Math.min(getHeight(), event.getY()));
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                getParent().requestDisallowInterceptTouchEvent(true);
                startX = x;
                startY = y;
                break;
            case MotionEvent.ACTION_MOVE:
                break;
            case MotionEvent.ACTION_UP:
                getParent().requestDisallowInterceptTouchEvent(false);
                performClick();
                break;
            case MotionEvent.ACTION_CANCEL:
                rectangle.setEmpty();
                getParent().requestDisallowInterceptTouchEvent(false);
                invalidate();
                return true;
            default:
                return true;
        }
        rectangle.set(Math.min(startX, x), Math.min(startY, y), Math.max(startX, x), Math.max(startY, y));
        invalidate();
        return true;
    }

    @Override public boolean performClick() {
        super.performClick();
        return true;
    }

    JSONObject geometry() throws Exception {
        float density = getResources().getDisplayMetrics().density;
        int width = Math.round(rectangle.width() / density);
        int height = Math.round(rectangle.height() / density);
        if (width < 1 || height < 1) throw new IllegalArgumentException("Draw a rectangle first.");
        return DesignDeskClient.fields("x", Math.round(rectangle.left / density), "y", Math.round(rectangle.top / density),
            "width", width, "height", height);
    }
}
