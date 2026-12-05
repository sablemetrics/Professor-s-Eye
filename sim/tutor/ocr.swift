// Live Tutor's eyes: Apple Vision text recognition on a captured frame, on-device.
//
//   ocr <image>                  → JSON [{"text", "conf", "x", "y", "w", "h"}] (boxes 0–1, origin top-left)
//   render <out.png> <line>...   → a 1280×720 test frame with these lines (self-checks; no footage needed)
//   print <image>...             → JSON [[float]]: a Vision feature print per image (images that look
//                                  alike are close; team preview icons are matched to Pokémon by it)
//
// Built on first use by sim/tutor/ocr.py (swiftc -O); the binary lives in sim/tutor/.build/.
import AppKit
import Foundation
import Vision

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
guard args.count >= 3 else { fail("usage: ocr <image> | render <out.png> <line>...") }

if args[1] == "render" {
    let size = NSSize(width: 1280, height: 720)
    let image = NSImage(size: size)
    image.lockFocus()
    NSColor(calibratedRed: 0.08, green: 0.1, blue: 0.16, alpha: 1).setFill()
    NSRect(origin: .zero, size: size).fill()
    let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.boldSystemFont(ofSize: 40), .foregroundColor: NSColor.white]
    for (i, line) in args[3...].enumerated() {
        (line as NSString).draw(at: NSPoint(x: 60, y: 600 - CGFloat(i) * 70), withAttributes: attrs)
    }
    image.unlockFocus()
    guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
          let png = rep.representation(using: .png, properties: [:]) else { fail("render failed") }
    do { try png.write(to: URL(fileURLWithPath: args[2])) } catch { fail("\(error)") }
    exit(0)
}

if args[1] == "print" {
    var out: [[Float]] = []
    for path in args[2...] {
        guard let cg = NSImage(contentsOfFile: path)?.cgImage(forProposedRect: nil, context: nil, hints: nil)
        else { fail("can't read image \(path)") }
        let req = VNGenerateImageFeaturePrintRequest()
        do { try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req]) } catch { fail("\(error)") }
        guard let fp = req.results?.first as? VNFeaturePrintObservation, fp.elementType == .float
        else { fail("no feature print for \(path)") }
        out.append(fp.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) })
    }
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out))
    exit(0)
}

guard args[1] == "ocr", let cg = NSImage(contentsOfFile: args[2])?.cgImage(forProposedRect: nil, context: nil, hints: nil)
else { fail("can't read image \(args.count > 2 ? args[2] : "")") }
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false  // Pokémon and move names aren't dictionary words
do { try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request]) } catch { fail("\(error)") }
let out: [[String: Any]] = (request.results ?? []).compactMap { obs in
    guard let best = obs.topCandidates(1).first else { return nil }
    let b = obs.boundingBox
    return ["text": best.string, "conf": Double(best.confidence),
            "x": Double(b.minX), "y": Double(1 - b.maxY), "w": Double(b.width), "h": Double(b.height)]
}
let data = try! JSONSerialization.data(withJSONObject: out)
FileHandle.standardOutput.write(data)
