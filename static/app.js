// ──────────────────────────────────────────
// State
// ──────────────────────────────────────────
let currentScannedURL = null;
let cameraStream      = null;
let scanInterval      = null;

// ──────────────────────────────────────────
// Switch tabs
// ──────────────────────────────────────────
function switchTab(tab) {
  document.getElementById('tabCamera').classList.toggle('active', tab === 'camera');
  document.getElementById('tabUpload').classList.toggle('active', tab === 'upload');
  document.getElementById('sectionCamera').classList.toggle('active', tab === 'camera');
  document.getElementById('sectionUpload').classList.toggle('active', tab === 'upload');
  if (tab !== 'camera') stopCamera();
}

// ──────────────────────────────────────────
// Start Camera
// ──────────────────────────────────────────
function startCamera() {
  const video  = document.getElementById('video');
  const status = document.getElementById('cameraStatus');

  status.textContent = '⏳ Requesting camera access...';

  navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment' }
  })
  .then(function(stream) {
    cameraStream       = stream;
    video.srcObject    = stream;
    status.textContent = '✅ Camera active — point at a QR code';
    status.style.color = '#3fb950';

    scanInterval = setInterval(function() {
      scanFrameFromCamera();
    }, 500);
  })
  .catch(function(err) {
    if (err.name === 'NotAllowedError') {
      status.textContent = '❌ Camera access denied. Please allow camera in your browser settings.';
    } else if (err.name === 'NotFoundError') {
      status.textContent = '❌ No camera found. Try the Upload tab instead.';
    } else {
      status.textContent = '❌ Camera error: ' + err.message;
    }
    status.style.color = '#f85149';
  });
}

// ──────────────────────────────────────────
// Stop Camera
// ──────────────────────────────────────────
function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(function(track) { track.stop(); });
    cameraStream = null;
  }
  if (scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
  }
}

// ──────────────────────────────────────────
// Scan frame from live camera
// ──────────────────────────────────────────
function scanFrameFromCamera() {
  const video  = document.getElementById('video');
  const canvas = document.getElementById('canvas');
  const status = document.getElementById('cameraStatus');

  if (video.readyState !== video.HAVE_ENOUGH_DATA) return;

  canvas.width  = video.videoWidth;
  canvas.height = video.videoHeight;

  const ctx       = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const code      = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: "attemptBoth"
  });

  if (code) {
    currentScannedURL  = code.data;
    status.textContent = '✅ QR Detected: ' + code.data;
    status.style.color = '#3fb950';
    clearInterval(scanInterval);
    scanInterval = null;
  }
}

// ──────────────────────────────────────────
// Handle File Upload — uses Flask/pyzbar
// ──────────────────────────────────────────
function handleFileUpload(event) {
  const file = event.target.files[0];
  if (!file) return;

  // Show preview
  const preview         = document.getElementById('previewImg');
  preview.style.display = 'block';
  preview.src           = URL.createObjectURL(file);

  const reader = new FileReader();
  reader.onload = function(e) {
    const base64Image = e.target.result;

    // Send to Flask for decoding with pyzbar
    fetch('http://127.0.0.1:5000/decode', {
      method  : 'POST',
      headers : { 'Content-Type': 'application/json' },
      body    : JSON.stringify({ image: base64Image })
    })
    .then(function(res) { return res.json(); })
    .then(function(data) {
      if (data.success) {
        currentScannedURL = data.url;
        alert('✅ QR code detected!\nURL found: ' + data.url + '\n\nNow click Verify QR Code!');
      } else {
        alert('❌ Could not read QR code.\n' + data.error + '\n\nTips:\n• Make sure QR fills most of the image\n• Try a screenshot instead of a photo');
      }
    })
    .catch(function(err) {
      alert('❌ Server error: ' + err.message + '\n\nMake sure server.py is running!');
    });
  };
  reader.readAsDataURL(file);
}

// ──────────────────────────────────────────
// Main verify — sends to Flask /verify
// ──────────────────────────────────────────
function verifyScan() {
  if (!currentScannedURL) {
    alert('No QR code scanned yet!\n\nCamera tab: Click Start Camera and point at a QR code.\nUpload tab: Upload a QR code image.');
    return;
  }

  const expectedUrl = document.getElementById('expectedUrl').value.trim();
  const btn         = document.getElementById('scanBtn');
  const scanningMsg = document.getElementById('scanningMsg');
  const resultsDiv  = document.getElementById('results');

  btn.disabled              = true;
  btn.textContent           = '⏳ Checking...';
  scanningMsg.style.display = 'block';
  resultsDiv.style.display  = 'none';

  fetch('http://127.0.0.1:5000/verify', {
    method  : 'POST',
    headers : { 'Content-Type': 'application/json' },
    body    : JSON.stringify({
      url      : currentScannedURL,
      expected : expectedUrl
    })
  })
  .then(function(res) { return res.json(); })
  .then(function(data) { showResults(data); })
  .catch(function(err) {
    alert('Could not connect to server.\nMake sure server.py is running!\n\nError: ' + err.message);
  })
  .finally(function() {
    btn.disabled              = false;
    btn.textContent           = '🔍 Verify QR Code';
    scanningMsg.style.display = 'none';
  });
}

// ──────────────────────────────────────────
// Show results
// ──────────────────────────────────────────
function showResults(data) {
  const resultsDiv = document.getElementById('results');
  const badge      = document.getElementById('riskBadge');
  const details    = document.getElementById('resultDetails');

  resultsDiv.style.display = 'block';

  const icons = {
    'SAFE'          : '✅',
    'REDIRECT'      : '⚠️',
    'PARTIAL MATCH' : '⚠️',
    'MISMATCH'      : '🚨',
    'THREAT'        : '🔴'
  };
  const colors = {
    'SAFE'          : 'risk-green',
    'REDIRECT'      : 'risk-orange',
    'PARTIAL MATCH' : 'risk-orange',
    'MISMATCH'      : 'risk-red',
    'THREAT'        : 'risk-red'
  };

  badge.className   = 'risk-badge ' + (colors[data.risk] || 'risk-orange');
  badge.textContent = (icons[data.risk] || '⚠️') + '  ' + data.risk + ' — ' + data.message;

  // Match label with keyword support
  let matchLabel = '';
  if (data.match === 'MATCH')
    matchLabel = '<span class="match-ok">✅ MATCH — Keyword found in destination</span>';
  else if (data.match === 'PARTIAL')
    matchLabel = '<span class="match-warn">⚠️ PARTIAL — Some keywords matched, not all</span>';
  else if (data.match === 'MISMATCH')
    matchLabel = '<span class="match-bad">🚨 MISMATCH — Keyword NOT found in destination!</span>';
  else
    matchLabel = '<span class="match-warn">— No keyword entered</span>';

  // Redirect chain
  let redirectHTML = '';
  if (data.redirect_chain && data.redirect_chain.length > 0) {
    redirectHTML = '<div class="redirect-list">';
    data.redirect_chain.forEach(function(url, i) {
      redirectHTML += '<p>' + (i + 1) + '. ' + url + '</p>';
    });
    redirectHTML += '</div>';
  }

  details.innerHTML = `
    <div class="info-row">
      <span class="info-label">🔍 Scanned URL</span>
      <span class="info-value">${data.scanned_url}</span>
    </div>
    <div class="info-row">
      <span class="info-label">🏁 Final Destination</span>
      <span class="info-value">${data.final_url}</span>
    </div>
    <div class="info-row">
      <span class="info-label">🎯 Keyword Entered</span>
      <span class="info-value">${data.expected_url || 'Not provided'}</span>
    </div>
    <div class="info-row">
      <span class="info-label">🔄 Keyword Match</span>
      <span class="info-value">${matchLabel}</span>
    </div>
    <div class="info-row">
      <span class="info-label">📡 Server Status</span>
      <span class="info-value">${data.status}</span>
    </div>
    <div class="info-row">
      <span class="info-label">🦠 Threat Check</span>
      <span class="info-value">${data.threat_type}</span>
    </div>
    ${data.redirect_chain && data.redirect_chain.length > 0 ? `
    <div class="info-row" style="flex-direction:column">
      <span class="info-label">↪️ Redirect Chain (${data.redirect_chain.length} hops)</span>
      ${redirectHTML}
    </div>` : ''}
  `;

  resultsDiv.scrollIntoView({ behavior: 'smooth' });
}