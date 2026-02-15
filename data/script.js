document.addEventListener("DOMContentLoaded", () => {
    // === DOM 元素獲取 ===
    const step1Div = document.getElementById('step1-select'),
          step2Div = document.getElementById('step2-crop'),
          step3Div = document.getElementById('step3-upload');
    
    const fileInput = document.getElementById("file-input"),
          cropperImage = document.getElementById('cropper-image'),
          cropButton = document.getElementById('crop-button'),
          finalPreview = document.getElementById('final-preview');

    const rotateLeftBtn = document.getElementById('rotate-left-btn'),
          rotateRightBtn = document.getElementById('rotate-right-btn'),
          flipHBtn = document.getElementById('flip-h-btn'),
          flipVBtn = document.getElementById('flip-v-btn'),
          resetBtn = document.getElementById('reset-btn');
          
    const clearScreenBtn = document.getElementById('clear-screen-btn');

    const uploadForm = document.getElementById("upload-form"),
          uploadButton = document.getElementById("upload-button"),
          statusDiv = document.getElementById("status");
    
    const processingCanvas = document.getElementById("image-canvas"),
          ctx = processingCanvas.getContext("2d", { willReadFrequently: true });

    // === 為 7.3吋 七色螢幕 (800x480) 設定常數 ===
    const EPD_WIDTH = 800, EPD_HEIGHT = 480;
    const EPD_BUFFER_SIZE = (EPD_WIDTH * EPD_HEIGHT) / 2;
    const EPD_ASPECT_RATIO = EPD_WIDTH / EPD_HEIGHT;

    // 根據您硬體驗證的最終正確調色盤
    const EPD_7COLOR_PALETTE = [
        { name: 'Black',  value: 0x0, rgb: [0, 0, 0] },
        { name: 'White',  value: 0x1, rgb: [255, 255, 255] },
        { name: 'Green',  value: 0x6, rgb: [0, 255, 0] },
        { name: 'Blue',   value: 0x5, rgb: [0, 0, 255] },
        { name: 'Red',    value: 0x3, rgb: [255, 0, 0] },
        { name: 'Yellow', value: 0x2, rgb: [255, 255, 0] },
        { name: 'Orange', value: 0x4, rgb: [255, 128, 0] },
    ];
    // 用於抖色的六色調色盤 (黑、白、綠、藍、紅、黃)
    const DITHER_PALETTE_6_COLORS = EPD_7COLOR_PALETTE.filter(c => c.name !== 'Orange');
    
    // 8x8 Bayer 矩陣 (用於有序抖動)
    const BAYER_MATRIX_8x8 = [
        [ 0, 32,  8, 40,  2, 34, 10, 42], [48, 16, 56, 24, 50, 18, 58, 26],
        [12, 44,  4, 36, 14, 46,  6, 38], [60, 28, 52, 20, 62, 30, 54, 22],
        [ 3, 35, 11, 43,  1, 33,  9, 41], [51, 19, 59, 27, 49, 17, 57, 25],
        [15, 47,  7, 39, 13, 45,  5, 37], [63, 31, 55, 23, 61, 29, 53, 21]
    ];
    const BAYER_FACTOR = 4;

    let cropper = null, croppedImageDataUrl = null;
    let scaleX = 1, scaleY = 1;

    // === 輔助函式 ===
    function resetToStep1() {
        step1Div.classList.remove('hidden');
        step2Div.classList.add('hidden');
        step3Div.classList.add('hidden');
        fileInput.value = '';
        if (cropper) { cropper.destroy(); cropper = null; }
        croppedImageDataUrl = null;
        finalPreview.src = '#';
        cropperImage.src = '';
        scaleX = 1; scaleY = 1;
        document.getElementById('mode-original').checked = true;
        statusDiv.textContent = "請選擇一張圖片開始。";
    }

    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
        });
    }

    function findClosestColor(r, g, b, palette) {
        let closest = { dist: Infinity, color: null };
        for (const c of palette) {
            const dist = Math.sqrt(Math.pow(r - c.rgb[0], 2) + Math.pow(g - c.rgb[1], 2) + Math.pow(b - c.rgb[2], 2));
            if (dist < closest.dist) {
                closest = { dist, color: c };
            }
        }
        return closest.color;
    }

    // === 清屏按鈕事件監聽 ===
    clearScreenBtn.addEventListener('click', async () => {
        if (!confirm('確定要清空電子紙螢幕嗎？這個操作會執行刷黑刷白。')) return;
        try {
            statusDiv.textContent = '正在發送清屏指令...';
            const response = await fetch('/clear');
            if (response.ok) {
                statusDiv.textContent = '清屏指令已發送，螢幕將在幾秒後刷新。';
            } else { throw new Error('指令發送失敗'); }
        } catch (err) {
            statusDiv.textContent = `錯誤: ${err.message}`;
        }
    });

    // === 步驟一：選擇檔案 (恢復完整的事件監聽) ===
    fileInput.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (event) => {
            resetToStep1();
            step1Div.classList.add('hidden');
            step2Div.classList.remove('hidden');
            cropperImage.src = event.target.result;
            cropper = new Cropper(cropperImage, {
                aspectRatio: EPD_ASPECT_RATIO, viewMode: 1, autoCropArea: 0.9, background: false,
            });
            statusDiv.textContent = "請編輯或調整裁切框。";
        };
        reader.readAsDataURL(file);
    });

    // === 綁定操作按鈕事件 ===
    rotateLeftBtn.addEventListener('click', () => cropper?.rotate(-90));
    rotateRightBtn.addEventListener('click', () => cropper?.rotate(90));
    flipHBtn.addEventListener('click', () => cropper && (scaleX = -scaleX, cropper.scaleX(scaleX)));
    flipVBtn.addEventListener('click', () => cropper && (scaleY = -scaleY, cropper.scaleY(scaleY)));
    resetBtn.addEventListener('click', () => cropper && (cropper.reset(), scaleX = 1, scaleY = 1));

    // === 步驟二：點擊裁切與預覽 ===
    cropButton.addEventListener('click', () => {
        if (!cropper) return;
        const croppedCanvas = cropper.getCroppedCanvas({ width: EPD_WIDTH, height: EPD_HEIGHT });
        const colorMode = document.querySelector('input[name="color-mode"]:checked').value;
        
        const tempCtx = processingCanvas.getContext('2d', { willReadFrequently: true });
        processingCanvas.width = EPD_WIDTH;
        processingCanvas.height = EPD_HEIGHT;
        tempCtx.drawImage(croppedCanvas, 0, 0);
        
        const imageData = tempCtx.getImageData(0, 0, EPD_WIDTH, EPD_HEIGHT);
        const pixels = imageData.data;

        if (colorMode === '7color') {
            for (let i = 0; i < pixels.length; i += 4) {
                const closest = findClosestColor(pixels[i], pixels[i + 1], pixels[i + 2], EPD_7COLOR_PALETTE);
                pixels[i] = closest.rgb[0]; pixels[i + 1] = closest.rgb[1]; pixels[i + 2] = closest.rgb[2];
            }
        } else if (colorMode === 'floyd') {
            const pixelsF32 = new Float32Array(pixels);
            for (let y = 0; y < EPD_HEIGHT; y++) {
                for (let x = 0; x < EPD_WIDTH; x++) {
                    const i = (y * EPD_WIDTH + x) * 4;
                    const oldR = pixelsF32[i], oldG = pixelsF32[i+1], oldB = pixelsF32[i+2];
                    const newColor = findClosestColor(oldR, oldG, oldB, DITHER_PALETTE_6_COLORS);
                    pixelsF32[i] = newColor.rgb[0]; pixelsF32[i+1] = newColor.rgb[1]; pixelsF32[i+2] = newColor.rgb[2];
                    const errR = oldR - newColor.rgb[0], errG = oldG - newColor.rgb[1], errB = oldB - newColor.rgb[2];
                    if (x + 1 < EPD_WIDTH) { const i2 = i + 4; pixelsF32[i2] += errR * 7/16; pixelsF32[i2+1] += errG * 7/16; pixelsF32[i2+2] += errB * 7/16; }
                    if (y + 1 < EPD_HEIGHT) {
                        if (x > 0) { const i2 = i + (EPD_WIDTH - 1) * 4; pixelsF32[i2] += errR * 3/16; pixelsF32[i2+1] += errG * 3/16; pixelsF32[i2+2] += errB * 3/16; }
                        const i2 = i + EPD_WIDTH * 4; pixelsF32[i2] += errR * 5/16; pixelsF32[i2+1] += errG * 5/16; pixelsF32[i2+2] += errB * 5/16;
                        if (x + 1 < EPD_WIDTH) { const i3 = i + (EPD_WIDTH + 1) * 4; pixelsF32[i3] += errR * 1/16; pixelsF32[i3+1] += errG * 1/16; pixelsF32[i3+2] += errB * 1/16; }
                    }
                }
            }
            imageData.data.set(new Uint8ClampedArray(pixelsF32));
        } else if (colorMode === 'bayer') {
            for (let y = 0; y < EPD_HEIGHT; y++) {
                for (let x = 0; x < EPD_WIDTH; x++) {
                    const i = (y * EPD_WIDTH + x) * 4;
                    const threshold = (BAYER_MATRIX_8x8[y % 8][x % 8] / 64) - 0.5;
                    const r = pixels[i] + threshold * BAYER_FACTOR, g = pixels[i+1] + threshold * BAYER_FACTOR, b = pixels[i+2] + threshold * BAYER_FACTOR;
                    const newColor = findClosestColor(r, g, b, DITHER_PALETTE_6_COLORS);
                    pixels[i] = newColor.rgb[0]; pixels[i+1] = newColor.rgb[1]; pixels[i+2] = newColor.rgb[2];
                }
            }
        }
        
        tempCtx.putImageData(imageData, 0, 0);
        croppedImageDataUrl = processingCanvas.toDataURL();
        finalPreview.src = croppedImageDataUrl;
        step2Div.classList.add('hidden');
        step3Div.classList.remove('hidden');
        statusDiv.textContent = "確認無誤後即可上傳。";
    });

    // === 步驟三：點擊上傳 ===
    uploadForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!croppedImageDataUrl) return;
        
        uploadButton.disabled = true;
        uploadButton.textContent = "處理中...";
        statusDiv.textContent = "步驟 1/2: 正在轉換像素資料...";

        try {
            const img = await loadImage(croppedImageDataUrl);
            ctx.drawImage(img, 0, 0);
            const imageData = ctx.getImageData(0, 0, EPD_WIDTH, EPD_HEIGHT);
            const pixels = imageData.data;
            const buffer = new Uint8Array(EPD_BUFFER_SIZE);

            for (let i = 0; i < EPD_BUFFER_SIZE; i++) {
                const p1_index = i * 2 * 4;
                const p2_index = (i * 2 + 1) * 4;
                const color1 = findClosestColor(pixels[p1_index], pixels[p1_index + 1], pixels[p1_index + 2], EPD_7COLOR_PALETTE);
                const color2 = findClosestColor(pixels[p2_index], pixels[p2_index + 1], pixels[p2_index + 2], EPD_7COLOR_PALETTE);
                buffer[i] = (color1.value << 4) | color2.value;
            }
            
            statusDiv.textContent = "步驟 2/2: 正在上傳到 ESP32...";
            const response = await fetch("/upload", {
                method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: buffer
            });

            if (response.ok) {
                statusDiv.textContent = `成功: ${await response.text()} 電子紙將在數秒後更新。`;
            } else { throw new Error(`伺服器錯誤: ${response.status} ${response.statusText}`); }
        } catch (err) {
            statusDiv.textContent = `錯誤: ${err.message}`;
        } finally {
            uploadButton.disabled = false;
            uploadButton.textContent = "上傳到電子紙";
            setTimeout(resetToStep1, 4000);
        }
    });
});