import React, { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';
import WSIEngine from './utils/WSIEngine';

function App() {
  const videoRef = useRef(null);
  const [devices, setDevices] = useState([]);
  const [selectedDevice, setSelectedDevice] = useState('');
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isScanning, setIsScanning] = useState(false);
  const [cvReady, setCvReady] = useState(false);

  // WSI Refs
  const wsiCanvasRef = useRef(null);
  const canvasWrapperRef = useRef(null);
  const globalPosRef = useRef({ x: 0, y: 0 }); // Vị trí hiện tại trên WSI canvas
  const lastDrawnPosRef = useRef({ x: 0, y: 0 }); // Vị trí cuối cùng đã vẽ
  const boundsRef = useRef({ minX: 0, maxX: 0, minY: 0, maxY: 0 }); // Track bounds
  const lastExpansionRef = useRef(0); // Frame count kể từ lần mở rộng trước
  const [confidence, setConfidence] = useState(0);
  const requestRef = useRef();

  useEffect(() => {
    async function getDevices() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        const deviceList = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = deviceList.filter(device => device.kind === 'videoinput');
        setDevices(videoDevices);
        if (videoDevices.length > 0) {
          setSelectedDevice(videoDevices[0].deviceId);
        }
        stream.getTracks().forEach(track => track.stop());
        setIsLoading(false);
      } catch (err) {
        setError('Không thể truy cập camera. Vui lòng kiểm tra quyền truy cập.');
        setIsLoading(false);
      }
    }
    getDevices();

    // Check if OpenCV is ready
    const checkCV = setInterval(() => {
      if (window.cv && window.cv.Mat) {
        setCvReady(true);
        clearInterval(checkCV);
      }
    }, 500);

    return () => clearInterval(checkCV);
  }, []);

  useEffect(() => {
    let stream = null;
    async function startStream() {
      if (!selectedDevice) return;

      try {
        if (videoRef.current && videoRef.current.srcObject) {
          videoRef.current.srcObject.getTracks().forEach(track => track.stop());
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: selectedDevice }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        });

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      } catch (err) {
        console.error('Error starting stream:', err);
        setError('Lỗi khi khởi động luồng video.');
      }
    }
    startStream();

    return () => {
      if (stream) {
        stream.getTracks().forEach(track => track.stop());
      }
    };
  }, [selectedDevice]);

  const handleCapture = () => {
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext('2d');

    // Apply filters to canvas before drawing
    ctx.filter = `brightness(${brightness}%) contrast(${contrast}%)`;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);

    const link = document.createElement('a');
    link.download = `microscope-capture-${new Date().toISOString()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const resetFilters = () => {
    setBrightness(100);
    setContrast(100);
  };

  const processFrame = useCallback(() => {
    if (!isScanning || !videoRef.current || !wsiCanvasRef.current) return;

    // 1. Tính toán độ dời
    const result = WSIEngine.calculateDisplacement(videoRef.current);
    const { dx, dy, confidence: currentConfidence } = result;
    setConfidence(currentConfidence);

    // 2. Cập nhật vị trí toàn cục
    globalPosRef.current.x += dx;
    globalPosRef.current.y += dy;

    const vw = videoRef.current.videoWidth;
    const vh = videoRef.current.videoHeight;
    const canvas = wsiCanvasRef.current;
    const ctx = canvas.getContext('2d');

    // 3. Cập nhật bounds
    const currentLeft = globalPosRef.current.x - vw / 2;
    const currentRight = globalPosRef.current.x + vw / 2;
    const currentTop = globalPosRef.current.y - vh / 2;
    const currentBottom = globalPosRef.current.y + vh / 2;

    boundsRef.current.minX = Math.min(boundsRef.current.minX, currentLeft);
    boundsRef.current.maxX = Math.max(boundsRef.current.maxX, currentRight);
    boundsRef.current.minY = Math.min(boundsRef.current.minY, currentTop);
    boundsRef.current.maxY = Math.max(boundsRef.current.maxY, currentBottom);

    // 4. Kiểm tra và mở rộng canvas nếu cần (kiểm tra vị trí frame hiện tại)
    const margin = 300; // Mở rộng khi còn cách biên 300px
    const drawX = canvas.width / 2 + globalPosRef.current.x;
    const drawY = canvas.height / 2 + globalPosRef.current.y;

    const needsExpansion =
      drawX - vw / 2 < margin ||
      drawX + vw / 2 > canvas.width - margin ||
      drawY - vh / 2 < margin ||
      drawY + vh / 2 > canvas.height - margin;

    // Tăng frame counter
    lastExpansionRef.current++;

    // Chỉ kiểm tra mở rộng khi có chuyển động thực sự
    const hasMovement = Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1;

    // Chỉ mở rộng nếu: có chuyển động, cần mở rộng, và đã qua cooldown
    if (hasMovement && needsExpansion && lastExpansionRef.current > 30) {
      // Lưu nội dung hiện tại
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = canvas.width;
      tempCanvas.height = canvas.height;
      const tempCtx = tempCanvas.getContext('2d');
      tempCtx.drawImage(canvas, 0, 0);

      const oldWidth = canvas.width;
      const oldHeight = canvas.height;

      // Mở rộng canvas (thêm 1000px mỗi lần để tránh mở rộng quá thường xuyên)
      const expansionSize = 1000;
      const newWidth = canvas.width + expansionSize;
      const newHeight = canvas.height + expansionSize;
      canvas.width = newWidth;
      canvas.height = newHeight;

      // Vẽ lại nội dung cũ vào chính trung tâm mới (offset exactly half of expansion)
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, newWidth, newHeight);
      ctx.drawImage(tempCanvas, expansionSize / 2, expansionSize / 2);

      // Điều chỉnh thanh cuộn để giữ nguyên góc nhìn
      if (canvasWrapperRef.current) {
        canvasWrapperRef.current.scrollLeft += expansionSize / 2;
        canvasWrapperRef.current.scrollTop += expansionSize / 2;
      }

      // Reset frame counter sau khi mở rộng
      lastExpansionRef.current = 0;
    }

    // 5. Vẽ frame mới nếu có chuyển động đủ lớn hoặc là frame đầu tiên
    const distSinceLastDraw = Math.sqrt(
      Math.pow(globalPosRef.current.x - lastDrawnPosRef.current.x, 2) +
      Math.pow(globalPosRef.current.y - lastDrawnPosRef.current.y, 2)
    );

    // Giảm ngưỡng xuống 15px: Vừa đủ mượt, vừa tránh trùng ảnh (ghosting)
    const shouldDraw = distSinceLastDraw > 15 || (!WSIEngine.isInitialized && isScanning);

    if (shouldDraw) {
      // Logic vẽ đơn giản hóa: Luôn tính từ trung tâm hiện tại của canvas
      // Vì chúng ta mở rộng đối xứng, trung tâm vật lý vẫn khớp với vị trí tương đối
      const finalDrawX = canvas.width / 2 + globalPosRef.current.x - vw / 2;
      const finalDrawY = canvas.height / 2 + globalPosRef.current.y - vh / 2;

      ctx.drawImage(
        videoRef.current,
        finalDrawX,
        finalDrawY,
        vw,
        vh
      );


      // Cập nhật vị trí vừa vẽ
      lastDrawnPosRef.current = { ...globalPosRef.current };

      // Auto-focus: Tự động cuộn để giữ vùng đang quét ở giữa tầm nhìn
      if (canvasWrapperRef.current) {
        const wrapper = canvasWrapperRef.current;
        const scrollMargin = 150; // Khoảng cách an toàn với biên
        const currentX = canvas.width / 2 + globalPosRef.current.x;
        const currentY = canvas.height / 2 + globalPosRef.current.y;

        const viewX = wrapper.scrollLeft;
        const viewY = wrapper.scrollTop;
        const viewW = wrapper.clientWidth;
        const viewH = wrapper.clientHeight;

        if (currentX < viewX + scrollMargin) {
          wrapper.scrollLeft = currentX - scrollMargin;
        } else if (currentX > viewX + viewW - scrollMargin) {
          wrapper.scrollLeft = currentX - viewW + scrollMargin;
        }

        if (currentY < viewY + scrollMargin) {
          wrapper.scrollTop = currentY - scrollMargin;
        } else if (currentY > viewY + viewH - scrollMargin) {
          wrapper.scrollTop = currentY - viewH + scrollMargin;
        }
      }
    }

    requestRef.current = requestAnimationFrame(processFrame);
  }, [isScanning]);

  useEffect(() => {
    if (isScanning) {
      // Init WSI Canvas
      const ctx = wsiCanvasRef.current.getContext('2d');
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, wsiCanvasRef.current.width, wsiCanvasRef.current.height);

      WSIEngine.reset();
      globalPosRef.current = { x: 0, y: 0 };
      lastDrawnPosRef.current = { x: 0, y: 0 };
      boundsRef.current = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
      lastExpansionRef.current = 0;
      setConfidence(0);
      requestRef.current = requestAnimationFrame(processFrame);

      // Cuộn vào giữa canvas khi bắt đầu
      setTimeout(() => {
        if (canvasWrapperRef.current && wsiCanvasRef.current) {
          const wrapper = canvasWrapperRef.current;
          const canvas = wsiCanvasRef.current;
          wrapper.scrollLeft = (canvas.width - wrapper.clientWidth) / 2;
          wrapper.scrollTop = (canvas.height - wrapper.clientHeight) / 2;
        }
      }, 100);
    } else {
      cancelAnimationFrame(requestRef.current);
    }
    return () => cancelAnimationFrame(requestRef.current);
  }, [isScanning, processFrame]);

  const toggleScanning = () => {
    if (!cvReady) {
      alert("OpenCV.js đang tải, vui lòng đợi...");
      return;
    }
    setIsScanning(!isScanning);
  };

  const downloadWSI = () => {
    const link = document.createElement('a');
    link.download = `wsi-output-${new Date().toISOString()}.png`;
    link.href = wsiCanvasRef.current.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="microscope-dashboard">
      <header className="dashboard-header">
        <div className="logo-section">
          <div className="pulse-icon"></div>
          <h1>Microscope Live Feed</h1>
        </div>
        <div className="device-selector">
          <label>Camera:</label>
          <select
            value={selectedDevice}
            onChange={(e) => setSelectedDevice(e.target.value)}
            disabled={isLoading}
          >
            {devices.map(device => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `Camera ${devices.indexOf(device) + 1}`}
              </option>
            ))}
          </select>
        </div>
      </header>

      <main className="dashboard-content">
        <div className="video-container">
          {error && <div className="error-overlay">{error}</div>}
          {isLoading && <div className="loading-overlay">Đang khởi tạo camera...</div>}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            style={{
              filter: `brightness(${brightness}%) contrast(${contrast}%)`
            }}
          />
          <div className="status-badge">LIVE</div>
        </div>

        <aside className="controls-panel">
          <section className="control-group">
            <h3>Image Adjustments</h3>
            <div className="slider-control">
              <div className="slider-header">
                <label>Brightness</label>
                <span>{brightness}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="200"
                value={brightness}
                onChange={(e) => setBrightness(e.target.value)}
              />
            </div>
            <div className="slider-control">
              <div className="slider-header">
                <label>Contrast</label>
                <span>{contrast}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="200"
                value={contrast}
                onChange={(e) => setContrast(e.target.value)}
              />
            </div>
            <button className="secondary-btn" onClick={resetFilters}>Reset Filters</button>
          </section>

          <section className="action-group">
            <button className="primary-btn capture-btn" onClick={handleCapture}>
              <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                <circle cx="12" cy="13" r="4"></circle>
              </svg>
              Capture Frame
            </button>

            <button
              className={`primary-btn scan-btn ${isScanning ? 'active' : ''}`}
              onClick={toggleScanning}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="23 4 23 10 17 10"></polyline>
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
              </svg>
              {isScanning ? 'Stop Scanning' : 'Start WSI Scan'}
            </button>
          </section>

          <section className="wsi-preview-section">
            <h3>WSI Preview</h3>
            <div className="canvas-wrapper" ref={canvasWrapperRef}>
              <canvas
                ref={wsiCanvasRef}
                width={2000}
                height={2000}
              />
            </div>
            {isScanning && (
              <div className="scanning-status">
                <p className="scanning-pulse">Scanning in progress...</p>
                <div className="confidence-meter">
                  <span>Confidence: {(confidence * 100).toFixed(0)}%</span>
                  <div className="meter-bar">
                    <div
                      className="meter-fill"
                      style={{
                        width: `${confidence * 100}%`,
                        backgroundColor: confidence > 0.8 ? '#00ff00' : confidence > 0.5 ? '#ffff00' : '#ff0000'
                      }}
                    ></div>
                  </div>
                </div>
              </div>
            )}
            {!isScanning && wsiCanvasRef.current && (
              <button className="secondary-btn" onClick={downloadWSI}>Download WSI</button>
            )}
          </section>

          <div className="info-card">
            <h4>Device Info</h4>
            <p><strong>Resolution:</strong> {videoRef.current?.videoWidth}x{videoRef.current?.videoHeight}</p>
            <p><strong>Status:</strong> Tracking Active</p>
          </div>
        </aside>
      </main>

      <footer className="dashboard-footer">
        <p>&copy; 2025 ABT Medical Imaging - Microscope Control System</p>
      </footer>
    </div>
  );
}

export default App;

