package com.opendex.phone.screen;

/**
 * Where the picture lies on the glass, in pixels. At first all of it shows: at the top of a phone that stands, so that
 * the hand below does not cover it, and in the middle otherwise. Enlarged, it moves along with the pointer. In a lens
 * the pointer is always in the middle, and the picture has one size.
 */
final class PicturePlace {
    static final double MOST = 4;
    /** The pointer stays this far from the border while there is more of the picture behind it. */
    private static final double MARGIN = 0.15;
    /** What a lens shows of the picture across, in the picture's pixels. */
    static final double LENS = 480;

    private double areaWidth;
    private double areaHeight;
    private boolean isLens;
    private double wholeWidth;                 // of the picture when all of it shows
    private double wholeHeight;
    private double scale = 1;
    private double left;
    private double top;

    void setLens(boolean on) {
        isLens = on;
    }

    /** Keeps the enlargement: the phone was turned, or the window has another size. */
    void fit(int areaWidth, int areaHeight, int pictureWidth, int pictureHeight) {
        this.areaWidth = areaWidth;
        this.areaHeight = areaHeight;
        double fits = Math.min((double) areaWidth / pictureWidth, (double) areaHeight / pictureHeight);
        wholeWidth = pictureWidth * fits;
        wholeHeight = pictureHeight * fits;
        if (isLens) scale = areaWidth / LENS / fits;
        moveTo(left, top);
    }

    /** {@code x}, {@code y}: what stays where it is, as a share of the picture. */
    void zoomBy(double ratio, double x, double y) {
        double glassX = left + x * width();
        double glassY = top + y * height();
        scale = Math.max(1, Math.min(MOST, scale * ratio));
        moveTo(glassX - x * width(), glassY - y * height());
    }

    /** Around a place on the glass, and along by so many pixels: what is under the fingers stays under them. */
    void drag(double ratio, double x, double y, double dx, double dy) {
        double shareX = (x - dx - left) / width();
        double shareY = (y - dy - top) / height();
        scale = Math.max(1, Math.min(MOST, scale * ratio));
        moveTo(x - shareX * width(), y - shareY * height());
    }

    /** The pointer has moved to this share of the picture. */
    void follow(double x, double y) {
        if (isLens) {                          // also past the picture's border, where there is nothing to see
            left = areaWidth / 2 - x * width();
            top = areaHeight / 2 - y * height();
            return;
        }
        double glassX = left + x * width();
        double glassY = top + y * height();
        moveTo(left + inside(glassX, areaWidth) - glassX, top + inside(glassY, areaHeight) - glassY);
    }

    private static double inside(double at, double size) {
        return Math.max(size * MARGIN, Math.min(size * (1 - MARGIN), at));
    }

    /** As near to there as it can be without a gap that the picture could fill. */
    private void moveTo(double x, double y) {
        double restX = areaWidth - width();
        double restY = areaHeight - height();
        left = restX >= 0 ? restX / 2 : Math.max(restX, Math.min(0, x));
        if (restY < 0) top = Math.max(restY, Math.min(0, y));
        else top = areaHeight > areaWidth ? 0 : restY / 2;
    }

    boolean isKnown() {
        return wholeWidth > 0;
    }

    double scale() {
        return scale;
    }

    double wholeWidth() {
        return wholeWidth;
    }

    double wholeHeight() {
        return wholeHeight;
    }

    double left() {
        return left;
    }

    double top() {
        return top;
    }

    double width() {
        return wholeWidth * scale;
    }

    double height() {
        return wholeHeight * scale;
    }
}
