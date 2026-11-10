import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const exec = promisify(execFile);

/**
 * Reads an image from the native Windows clipboard as a PNG base64 DataURL.
 * Supports PNG (with 32-bit alpha transparency), CF_DIB, CF_BITMAP, and device-independent
 * bitmaps copied from MS Paint, Windows Snipping Tool, Chrome/Edge, Word, Telegram, etc.
 */
export async function readWindowsClipboardImage() {
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$data = [System.Windows.Forms.Clipboard]::GetDataObject()
if ($data -ne $null) {
    if ($data.GetDataPresent("PNG")) {
        $stream = $data.GetData("PNG")
        if ($stream -is [byte[]]) {
            [Convert]::ToBase64String($stream)
        } elseif ($stream -is [System.IO.MemoryStream]) {
            [Convert]::ToBase64String($stream.ToArray())
        } elseif ($stream -is [System.IO.Stream]) {
            $ms = New-Object System.IO.MemoryStream
            $stream.CopyTo($ms)
            $bytes = $ms.ToArray()
            [Convert]::ToBase64String($bytes)
            $ms.Dispose()
        }
    } elseif ($data.GetDataPresent([System.Windows.Forms.DataFormats]::Bitmap) -or [System.Windows.Forms.Clipboard]::ContainsImage()) {
        $img = [System.Windows.Forms.Clipboard]::GetImage()
        if ($img) {
            $ms = New-Object System.IO.MemoryStream
            $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
            $bytes = $ms.ToArray()
            [Convert]::ToBase64String($bytes)
            $ms.Dispose()
            $img.Dispose()
        }
    } elseif ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
        $files = [System.Windows.Forms.Clipboard]::GetFileDropList()
        if ($files.Count -gt 0) {
            $first = $files[0]
            if (Test-Path $first) {
                $img = [System.Drawing.Image]::FromFile($first)
                if ($img) {
                    $ms = New-Object System.IO.MemoryStream
                    $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
                    $bytes = $ms.ToArray()
                    [Convert]::ToBase64String($bytes)
                    $ms.Dispose()
                    $img.Dispose()
                }
            }
        }
    }
}
`;
  try {
    const { stdout } = await exec("powershell", [
      "-Sta",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      psScript,
    ]);
    const b64 = stdout.trim();
    if (b64 && b64.length > 50) {
      return `data:image/png;base64,${b64}`;
    }
  } catch (err) {
    console.warn("readWindowsClipboardImage error:", err);
  }
  return null;
}

/**
 * Writes an image buffer or data URL to the native Windows clipboard.
 * Sets both 32-bit transparent "PNG" stream for modern apps/browsers and
 * clean 24bpp Bitmap on white background for legacy Win32/GDI apps (MS Paint).
 */
export async function writeWindowsClipboardImage(dataUrlOrBuffer) {
  let buf;
  if (typeof dataUrlOrBuffer === "string" && dataUrlOrBuffer.startsWith("data:")) {
    const b64 = dataUrlOrBuffer.split(",")[1];
    buf = Buffer.from(b64, "base64");
  } else if (Buffer.isBuffer(dataUrlOrBuffer)) {
    buf = dataUrlOrBuffer;
  } else if (dataUrlOrBuffer?.buffer) {
    buf = Buffer.from(dataUrlOrBuffer.buffer, dataUrlOrBuffer.byteOffset || 0, dataUrlOrBuffer.byteLength || dataUrlOrBuffer.length);
  } else {
    buf = Buffer.from(dataUrlOrBuffer);
  }

  const tempFile = path.join(os.tmpdir(), `cxp-clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.png`);
  await fs.writeFile(tempFile, buf);

  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$filePath = "${tempFile.replace(/\\/g, "\\\\")}"
if (Test-Path $filePath) {
    $rawBytes = [System.IO.File]::ReadAllBytes($filePath)
    $msPng = New-Object System.IO.MemoryStream(,$rawBytes)
    $msImg = New-Object System.IO.MemoryStream(,$rawBytes)
    $srcImg = [System.Drawing.Image]::FromStream($msImg)

    # Composite 24bpp Bitmap on white background for legacy Win32 GDI applications (MS Paint fallback)
    $bmpWhite = New-Object System.Drawing.Bitmap $srcImg.Width, $srcImg.Height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $gw = [System.Drawing.Graphics]::FromImage($bmpWhite)
    $gw.Clear([System.Drawing.Color]::White)
    $gw.DrawImage($srcImg, 0, 0, $srcImg.Width, $srcImg.Height)
    $gw.Dispose()
    $srcImg.Dispose()
    $msImg.Dispose()

    $data = New-Object System.Windows.Forms.DataObject
    $data.SetData("PNG", $msPng)
    $data.SetData([System.Windows.Forms.DataFormats]::Bitmap, $bmpWhite)
    [System.Windows.Forms.Clipboard]::SetDataObject($data, $true)
}
`;
  try {
    await exec("powershell", [
      "-Sta",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      psScript,
    ]);
    return true;
  } catch (err) {
    console.warn("writeWindowsClipboardImage error:", err);
    return false;
  } finally {
    await fs.rm(tempFile, { force: true });
  }
}
