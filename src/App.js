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
  const globalPosRef = useRef({ x: 0, y: 0 }); // Vị trí hiện tại trên WSI canvas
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
    const { dx, dy } = WSIEngine.calculateDisplacement(videoRef.current);

    // 2. Cập nhật vị trí toàn cục
    globalPosRef.current.x += dx;
    globalPosRef.current.y += dy;

    // 3. Vẽ khung hình lên WSI Canvas
    const ctx = wsiCanvasRef.current.getContext('2d');
    const vw = videoRef.current.videoWidth;
    const vh = videoRef.current.videoHeight;
    const cw = wsiCanvasRef.current.width;
    const ch = wsiCanvasRef.current.height;

    // Vẽ video frame vào trung tâm canvas + offset
    ctx.drawImage(
      videoRef.current,
      cw / 2 + globalPosRef.current.x - vw / 2,
      ch / 2 + globalPosRef.current.y - vh / 2,
      vw,
      vh
    );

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
      requestRef.current = requestAnimationFrame(processFrame);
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

            <button
              className="primary-btn save-wsi-btn"
              onClick={downloadWSI}
              disabled={isScanning}
              style={{
                background: 'linear-gradient(135deg, #00c6ff 0%, #0072ff 100%)',
                marginTop: '10px'
              }}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
                <polyline points="17 21 17 13 7 13 7 21"></polyline>
                <polyline points="7 3 7 8 15 8"></polyline>
              </svg>
              Save WSI Image
            </button>
          </section>

          <section className="wsi-preview-section">
            <h3>WSI Preview</h3>
            <div className="canvas-wrapper">
              <canvas
                ref={wsiCanvasRef}
                width={2000}
                height={2000}
                style={{
                  width: '100%',
                  height: 'auto',
                  background: '#000',
                  borderRadius: '8px'
                }}
              />
            </div>
            {isScanning && <p className="scanning-pulse">Scanning in progress...</p>}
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

