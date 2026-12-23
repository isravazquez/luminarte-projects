import AppKit
import WebKit
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
@MainActor func run() async throws {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let rules = #"[{"trigger":{"url-filter":"^https?://.*"},"action":{"type":"block"}},{"trigger":{"url-filter":"^http://127\\.0\\.0\\.1:"},"action":{"type":"ignore-previous-rules"}}]"#
    let list = try await WKContentRuleListStore.default().compileContentRuleList(forIdentifier:"luminarte-local-baseline",encodedContentRuleList:rules)
    config.userContentController.add(list!)
    let script = """
      const pending = new Map(), raf = requestAnimationFrame.bind(window);
      let frames = 0, events = [];
      window.requestAnimationFrame = cb => {
        const id = raf(time=>{pending.delete(id);frames++;cb(time)}); pending.set(id,cb); return id;
      };
      window.step = () => {
        const queue=[...pending]; pending.clear();
        for(const [id,cb] of queue){cancelAnimationFrame(id);cb(performance.now())}
      };
      for (const type of ['before-render','load','error']) document.addEventListener(type,e=>{
        if(e.target.localName==='model-viewer') events.push(type);
      },true);
      window.state = ()=>JSON.stringify({visible:document.visibilityState,loaded:document.querySelector('model-viewer')?.loaded,
        label:document.querySelector('[data-model-progress-label]')?.textContent,
        overlay:document.querySelector('[data-model-loading]')?.getAttribute('aria-hidden'),events,frames,queued:pending.size});
    """
    config.userContentController.addUserScript(WKUserScript(source:script, injectionTime:.atDocumentStart, forMainFrameOnly:true))
    for port in [4321,8787] {
        let view = WKWebView(frame:NSRect(x:0,y:0,width:1440,height:900),configuration:config)
        view.load(URLRequest(url:URL(string:"http://127.0.0.1:\(port)/preview/completo")!))
        try await Task.sleep(nanoseconds: 4500000000)
        for code in ["state()","step();state()","step();state()","state()"] {
            print(port,try await view.evaluateJavaScript(code) as Any)
        }
    }
}
Task { @MainActor in
    do { try await run(); exit(0) } catch {print(error);exit(1)}
}
app.run()
