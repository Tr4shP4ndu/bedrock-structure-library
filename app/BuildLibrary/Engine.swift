import Foundation
import UniformTypeIdentifiers
import WebKit
import WorldKit

/// Turns blocks into models and builds into packs, with the same JavaScript that makes the packs on a computer. It runs in a hidden web view.
@MainActor
final class Engine: NSObject, WKNavigationDelegate {
    static let shared = Engine()
    private var view: WKWebView?
    private var waiting: [CheckedContinuation<Void, any Error>] = []
    private var isReady = false

    struct Models: Decodable, Sendable { let texture: String; let isPlain: Bool; let blocks: [[Float]] }
    struct PackInput: Encodable, Sendable { let name, title, folder: String; let size: [Int]; let data: String; var stock: [Stock] = [] }

    func models(_ row: Data, near: [[[Int]]]) async throws -> Models {
        let text = try await call("return JSON.stringify(await engine.models(structure, near))", ["structure": row.base64EncodedString(), "near": near])
        return try await Task.detached { try JSONDecoder().decode(Models.self, from: Data(text.utf8)) }.value
    }

    struct Item: Decodable, Sendable { let id, name: String; let count: Int; let icon: String? }

    func materials(_ row: Data, counts: [Int]) async throws -> [Item] {
        let text = try await call("return JSON.stringify(await engine.materials(structure, counts))", ["structure": row.base64EncodedString(), "counts": counts])
        return try JSONDecoder().decode([Item].self, from: Data(text.utf8))
    }

    func items(_ names: [String], row: Data?, rows: [Int]) async throws -> [Item] {
        let text = try await call("return JSON.stringify(await engine.items(names, structure, rows))", ["names": names, "structure": row?.base64EncodedString() ?? "", "rows": rows])
        return try JSONDecoder().decode([Item].self, from: Data(text.utf8))
    }

    struct PackID: Encodable, Sendable { let uuid, title: String }

    /// A pack with builds for the bench, or without `pack` the Structure Bench itself.
    func pack(_ builds: [PackInput], version: [Int], as pack: PackID? = nil) async throws -> Data {
        let input = String(decoding: try JSONEncoder().encode(builds), as: UTF8.self)
        let about = String(decoding: try JSONEncoder().encode(pack), as: UTF8.self)
        let text = try await call("return await engine.pack(JSON.parse(input), version, JSON.parse(about) ?? undefined)", ["input": input, "version": version, "about": about])
        guard let data = Data(base64Encoded: text) else { throw WorldError("The pack came out damaged. Please try again.") }
        return data
    }

    private func call(_ script: String, _ arguments: [String: Any]) async throws -> String {
        let view = try await ready()
        do {
            // The page can finish loading just before its script has run.
            let script = "for (let i = 0; !window.engine && i < 200; i++) await new Promise((r) => setTimeout(r, 50));\n" + script
            guard let text = try await view.callAsyncJavaScript(script, arguments: arguments, contentWorld: .page) as? String else {
                throw WorldError("The model maker gave no answer.")
            }
            return text
        } catch let error as WKError {
            if error.code == .webContentProcessTerminated {
                throw WorldError("This was too much for the iPhone's memory. Try fewer or smaller builds.")
            }
            let message = error.userInfo["WKJavaScriptExceptionMessage"] as? String
            throw WorldError(message ?? error.localizedDescription)
        }
    }

    private func ready() async throws -> WKWebView {
        if view == nil {
            let configuration = WKWebViewConfiguration()
            configuration.setURLSchemeHandler(EngineFiles(), forURLScheme: "engine")
            #if DEBUG
            let log = "globalThis.__keepLogs = true; for (const k of ['log','info','warn','error']) console[k] = (...a) => webkit.messageHandlers.log.postMessage(k + ': ' + a.map((x) => x instanceof Error ? x.stack : typeof x === 'string' ? x : '…').join(' ').slice(0, 600)); addEventListener('unhandledrejection', (e) => console.error('unhandled', e.reason)); addEventListener('error', (e) => console.error('error', e.message));"
            configuration.userContentController.addUserScript(WKUserScript(source: log, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            configuration.userContentController.add(EngineLog(), name: "log")
            #endif
            let new = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: configuration)
            new.navigationDelegate = self
            new.isUserInteractionEnabled = false
            new.accessibilityElementsHidden = true
            new.alpha = 0.01
            // iOS pauses web views that aren't in a window.
            (UIApplication.shared.connectedScenes.first as? UIWindowScene)?.windows.first?.insertSubview(new, at: 0)
            view = new
            new.load(URLRequest(url: URL(string: "engine://app/index.html")!))
        }
        if !isReady { try await withCheckedThrowingContinuation { waiting.append($0) } }
        guard let view else { throw WorldError("The model maker stopped.") }
        return view
    }

    private func finish(_ error: (any Error)?) {
        isReady = error == nil
        if error != nil {
            view?.removeFromSuperview()
            view = nil
        }
        for continuation in waiting { if let error { continuation.resume(throwing: error) } else { continuation.resume() } }
        waiting = []
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(nil) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { finish(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { finish(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(WorldError("The model maker stopped.")) }
}

#if DEBUG
private final class EngineLog: NSObject, WKScriptMessageHandler {
    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) { print("ENGINE", message.body) }
}
#endif

/// Serves the engine's files, and Minecraft's textures from Mojang's public repository. Those are downloaded once and kept.
@MainActor
private final class EngineFiles: NSObject, WKURLSchemeHandler {
    private var tasks: [ObjectIdentifier: Task<Void, Never>] = [:]
    private let bundle = Bundle.main.url(forResource: "Engine", withExtension: "bundle")

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let id = ObjectIdentifier(task)
        guard let url = task.request.url else { return }
        tasks[id] = Task {
            defer { tasks[id] = nil }
            do {
                let (data, status) = try await Self.load(url.path(percentEncoded: false), bundle)
                if Task.isCancelled { return }
                let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                let headers = ["Content-Type": type, "Content-Length": String(data.count), "Access-Control-Allow-Origin": "*"]
                task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
                task.didReceive(data)
                task.didFinish()
            } catch {
                if !Task.isCancelled { task.didFailWithError(error) }
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        tasks.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }

    private nonisolated static func load(_ path: String, _ bundle: URL?) async throws -> (Data, Int) {
        let path = String(path.dropFirst())
        guard !path.split(separator: "/").contains("..") else { return (Data(), 404) }
        guard path.hasPrefix("cdn/") else {
            guard let bundle, let data = try? Data(contentsOf: bundle.appending(path: path)) else { return (Data(), 404) }
            return (data, 200)
        }
        let file = URL.cachesDirectory.appending(path: "Minecraft").appending(path: path)
        if let data = try? Data(contentsOf: file) { return (data, 200) }
        guard let remote = URL(string: "https://cdn.jsdelivr.net/")?.appending(path: path.dropFirst(4)) else { return (Data(), 404) }
        let (data, response) = try await URLSession.shared.data(from: remote)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 500
        if status == 200 {
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? data.write(to: file, options: .atomic)
        }
        return (data, status)
    }
}
