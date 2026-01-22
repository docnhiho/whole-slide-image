/* global cv */

class WSIEngine {
    constructor() {
        this.prevFrame = null;
        this.globalPos = { x: 0, y: 0 };
        this.isInitialized = false;
        // Internal canvas for processing video frames
        this.tempCanvas = document.createElement('canvas');
        this.tempCtx = this.tempCanvas.getContext('2d');
    }

    /**
     * Tính toán độ dời giữa khung hình cũ và khung hình mới
     * @param {HTMLVideoElement} videoElement 
     * @returns {Object} Displacement {dx, dy}
     */
    calculateDisplacement(videoElement) {
        if (!window.cv || !window.cv.Mat) return { dx: 0, dy: 0 };

        // 1. Chuyển video frame sang Canvas rồi mới sang OpenCV Mat
        if (this.tempCanvas.width !== videoElement.videoWidth || this.tempCanvas.height !== videoElement.videoHeight) {
            this.tempCanvas.width = videoElement.videoWidth;
            this.tempCanvas.height = videoElement.videoHeight;
        }

        this.tempCtx.drawImage(videoElement, 0, 0);
        let src = cv.imread(this.tempCanvas);

        let gray = new cv.Mat();
        cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);

        if (!this.isInitialized) {
            this.prevFrame = gray;
            this.isInitialized = true;
            src.delete();
            return { dx: 0, dy: 0 };
        }

        // 2. Template Matching để tìm chuyển động
        // Lấy một vùng ở giữa ảnh cũ làm mẫu (template)
        const patchSize = 300; // Tăng kích thước patch để bắt được nhiều chi tiết hơn
        const centerX = Math.floor(gray.cols / 2);
        const centerY = Math.floor(gray.rows / 2);

        let rect = new cv.Rect(centerX - patchSize / 2, centerY - patchSize / 2, patchSize, patchSize);
        let template = this.prevFrame.roi(rect);

        let result = new cv.Mat();
        let mask = new cv.Mat();

        // Tìm template trong ảnh mới
        cv.matchTemplate(gray, template, result, cv.TM_CCOEFF_NORMED, mask);
        let minMax = cv.minMaxLoc(result, mask);
        // 3. Tính toán dx, dy (Integer chính xác)
        let maxLoc = minMax.maxLoc;
        let maxVal = minMax.maxVal;

        // Khởi tạo dx, dy
        let dx = 0;
        let dy = 0;

        // Không dùng Sub-pixel để đảm bảo hiệu năng cao nhất trên Web
        if (maxVal > 0.85) {
            dx = maxLoc.x - (centerX - patchSize / 2);
            dy = maxLoc.y - (centerY - patchSize / 2);

            // Lọc bỏ nhiễu nhỏ (jitter) < 2 pixel
            if (Math.abs(dx) < 2) dx = 0;
            if (Math.abs(dy) < 2) dy = 0;

            // Giới hạn chuyển động tối đa mỗi frame
            if (Math.abs(dx) > 100 || Math.abs(dy) > 100) {
                dx = 0;
                dy = 0;
            }
        }

        // Cập nhật khung hình trước đó
        this.prevFrame.delete();
        this.prevFrame = gray;

        // Giải phóng bộ nhớ
        src.delete();
        template.delete();
        result.delete();
        mask.delete();

        return { dx: -dx, dy: -dy, confidence: maxVal };
    }

    reset() {
        if (this.prevFrame) this.prevFrame.delete();
        this.prevFrame = null;
        this.isInitialized = false;
        this.globalPos = { x: 0, y: 0 };
    }
}

export default new WSIEngine();
