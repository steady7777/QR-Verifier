from flask import Flask, request, jsonify, render_template
from flask_cors import CORS
import requests
import cv2
import numpy as np
import base64
import io

app = Flask(__name__)
CORS(app)

# ──────────────────────────────────────────
# Serve frontend
# ──────────────────────────────────────────
@app.route("/")
def home():
    return render_template("index.html")

# ──────────────────────────────────────────
# Decode QR from uploaded image (opencv)
# ──────────────────────────────────────────
@app.route("/decode", methods=["POST"])
def decode_qr():
    try:
        data       = request.get_json()
        image_data = data.get("image", "")

        # Remove base64 header
        if "," in image_data:
            image_data = image_data.split(",")[1]

        # Convert base64 to opencv image
        img_bytes  = base64.b64decode(image_data)
        img_array  = np.frombuffer(img_bytes, dtype=np.uint8)
        img        = cv2.imdecode(img_array, cv2.IMREAD_COLOR)

        if img is None:
            return jsonify({ "success": False, "error": "Could not read image" })

        # Try 1: Normal decode
        detector   = cv2.QRCodeDetector()
        result, bbox, _ = detector.detectAndDecode(img)

        if result:
            return jsonify({ "success": True, "url": result })

        # Try 2: Resize larger for small QR codes
        img_large  = cv2.resize(img, (img.shape[1]*2, img.shape[0]*2))
        result, bbox, _ = detector.detectAndDecode(img_large)

        if result:
            return jsonify({ "success": True, "url": result })

        # Try 3: Grayscale + threshold
        gray       = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        _, thresh  = cv2.threshold(gray, 128, 255, cv2.THRESH_BINARY)
        img_thresh = cv2.cvtColor(thresh, cv2.COLOR_GRAY2BGR)
        result, bbox, _ = detector.detectAndDecode(img_thresh)

        if result:
            return jsonify({ "success": True, "url": result })

        # Try 4: Sharpen image
        kernel     = np.array([[0,-1,0],[-1,5,-1],[0,-1,0]])
        sharpened  = cv2.filter2D(img, -1, kernel)
        result, bbox, _ = detector.detectAndDecode(sharpened)

        if result:
            return jsonify({ "success": True, "url": result })

        return jsonify({ "success": False, "error": "No QR code found in image" })

    except Exception as e:
        return jsonify({ "success": False, "error": str(e) })

# ──────────────────────────────────────────
# Follow redirects to find real URL
# ──────────────────────────────────────────
def follow_redirects(url):
    try:
        response       = requests.get(url, allow_redirects=True, timeout=10)
        redirect_chain = [r.url for r in response.history]
        return response.url, redirect_chain, "reachable"
    except requests.exceptions.ConnectionError:
        return url, [], "unreachable"
    except requests.exceptions.Timeout:
        return url, [], "timeout"
    except Exception as e:
        return url, [], str(e)

# ──────────────────────────────────────────
# Check URLhaus threat database (free)
# ──────────────────────────────────────────
def check_urlhaus(url):
    try:
        response = requests.post(
            "https://urlhaus-api.abuse.ch/v1/url/",
            data={"url": url},
            timeout=10
        )
        data = response.json()
        if data.get("query_status") == "is_listed":
            return True, data.get("threat", "malware")
        return False, "clean"
    except:
        return False, "unavailable"

# ──────────────────────────────────────────
# Keyword matching
# ──────────────────────────────────────────
def compare_urls(expected, final):
    final_lower    = final.lower()
    expected_lower = expected.lower().strip()

    # Remove common prefixes
    expected_lower = expected_lower.replace("https://", "").replace("http://", "").replace("www.", "")

    # Full keyword match
    if expected_lower in final_lower:
        return "MATCH"

    # Word by word match
    words         = [w for w in expected_lower.split() if len(w) > 2]
    matched_words = [w for w in words if w in final_lower]

    if len(words) == 0:
        return "NO_EXPECTED"
    elif len(matched_words) == len(words):
        return "MATCH"
    elif len(matched_words) > 0:
        return "PARTIAL"
    else:
        return "MISMATCH"

# ──────────────────────────────────────────
# Main /verify route
# ──────────────────────────────────────────
@app.route("/verify", methods=["POST"])
def verify():
    data         = request.get_json()
    scanned_url  = data.get("url", "")
    expected_url = data.get("expected", "")

    if not scanned_url:
        return jsonify({"error": "No URL provided"}), 400

    # Follow redirects
    final_url, redirect_chain, status = follow_redirects(scanned_url)

    # Check threat database
    flagged, threat_type = check_urlhaus(final_url)

    # Keyword match
    match_result = compare_urls(expected_url, final_url) if expected_url else "NO_EXPECTED"

    # Calculate overall risk
    if flagged:
        risk    = "THREAT"
        color   = "red"
        message = "DANGER — This QR code leads to a known malware site. Do NOT visit."
    elif match_result == "MISMATCH":
        risk    = "MISMATCH"
        color   = "red"
        message = "WARNING — QR code does not lead to expected destination. It may be tampered."
    elif match_result == "PARTIAL":
        risk    = "PARTIAL MATCH"
        color   = "orange"
        message = "CAUTION — Only some keywords matched. Double check the destination."
    elif len(redirect_chain) > 0:
        risk    = "REDIRECT"
        color   = "orange"
        message = "CAUTION — This QR code redirects before reaching the final destination."
    else:
        risk    = "SAFE"
        color   = "green"
        message = "All clear — QR code goes exactly where expected."

    return jsonify({
        "scanned_url"    : scanned_url,
        "final_url"      : final_url,
        "expected_url"   : expected_url,
        "match"          : match_result,
        "redirect_chain" : redirect_chain,
        "risk"           : risk,
        "color"          : color,
        "message"        : message,
        "threat_type"    : threat_type,
        "status"         : status
    })

if __name__ == "__main__":
    app.run(debug=True, port=5000)