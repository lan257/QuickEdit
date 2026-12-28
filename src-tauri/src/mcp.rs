//! Opt-in, stateless Streamable HTTP (JSON responses) for the main QuickEdit window.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};

const VERSIONS: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26"];
const HELP: [&str; 2] = ["quickedit://help/snapshot", "quickedit://help/annotation"];
const DENIED: &str = "请指定有效的本机文档路径，不能使用设备、网络路径或应用内部文件。";
struct Session {
    draining: bool,
    client: String,
    pending: HashMap<String, mpsc::Sender<Value>>,
    _stop: mpsc::Sender<()>,
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);
#[cfg(all(windows, not(feature = "portable")))]
pub fn running() -> bool {
    SESSION.lock().unwrap().as_ref().is_some_and(|s| !s.draining)
}
struct Server {
    host: String,
    token: String,
    client: String,
    app: AppHandle,
}
fn random_id() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "无法生成连接凭据。")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

#[tauri::command]
pub fn mcp_start(app: AppHandle, token: String) -> Result<Value, String> {
    if token.len() != 64 || !token.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("连接地址无效".into());
    }
    let listener =
        TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 37865)).map_err(|e| format!("MCP 端口 37865 不可用，请检查其他实例。{e}"))?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let server = Arc::new(Server {
        host: listener
            .local_addr()
            .map_err(|e| e.to_string())?
            .to_string(),
        token,
        client: random_id()?,
        app,
    });
    let info = json!({"url":format!("http://{}/mcp/{}",server.host,server.token),"client":server.client});
    let (stop, disconnected) = mpsc::channel();
    let mut session = SESSION.lock().unwrap();
    let client = server.client.clone();
    thread::Builder::new().name("qe-mcp".into()).spawn(move || {
        while disconnected.try_recv()==Err(mpsc::TryRecvError::Empty) {
            match listener.accept() {
                Ok((mut socket, _)) => {
                    if Arc::strong_count(&server)>8 { continue; }
                    let server=server.clone();
                    let _=thread::Builder::new().spawn(move || {
                        let _=socket.set_read_timeout(Some(Duration::from_secs(4)));
                        let _=socket.set_write_timeout(Some(Duration::from_secs(4)));
                        let (status,body)=match request(&mut socket,&server.host,&server.token) {
                            Err(status)=>(status,None),
                            Ok(body)=>dispatch(&server, body),
                        };
                        let body=body.map(|v|v.to_string()).unwrap_or_default();
                        let headers=match status {405=>"Allow: POST\r\n",_=>""};
                        let reason=tauri::http::StatusCode::from_u16(status).ok().and_then(|s|s.canonical_reason()).unwrap_or("");
                        let _=write!(socket,"HTTP/1.1 {status} {reason}\r\n{headers}Content-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
                    });
                },
                Err(e) if e.kind()==std::io::ErrorKind::WouldBlock => {let _=disconnected.recv_timeout(Duration::from_millis(40));},
                Err(_)=>break,
            }
        }
    }).map_err(|e|e.to_string())?;
    *session = Some(Session {
        draining: false,
        client,
        pending: HashMap::new(),
        _stop: stop,
    });
    Ok(info)
}
#[tauri::command]
pub fn mcp_stop() {
    *SESSION.lock().unwrap() = None;
}

#[cfg(all(windows, not(feature = "portable")))]
pub fn drain() {
    loop {
        {
            let mut guard = SESSION.lock().unwrap();
            let Some(session) = guard.as_mut() else { return };
            session.draining = true;
            if session.pending.is_empty() {
                *guard = None;
                break;
            }
        }
        thread::sleep(Duration::from_millis(25));
    }
    // Let the listener close and the final response reach the client.
    thread::sleep(Duration::from_millis(100));
}
#[tauri::command]
pub fn mcp_reply(id: String, result: Value) -> Result<(), String> {
    let tx = SESSION
        .lock()
        .unwrap()
        .as_mut()
        .and_then(|s| s.pending.remove(&id))
        .ok_or("请求已结束。")?;
    tx.send(result).map_err(|_| "请求已结束。".into())
}

fn plain_entry(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

#[cfg(windows)]
fn is_local_drive(letter: u8) -> bool {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    let root = [letter as u16, b':' as u16, b'\\' as u16, 0];
    // SAFETY: root holds a NUL-terminated UTF-16 drive path for the entire call.
    matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6)
}

fn valid_part(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    !part.ends_with([' ', '.'])
        && !part.contains([':', '\0', '*', '?'])
        && !matches!(stem.as_str(), "NUL" | "CON" | "AUX" | "PRN" | "CONIN$" | "CONOUT$")
        && !["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(*prefix).is_some_and(|n| {
                n.chars().count() == 1 && "0123456789¹²³".contains(n)
            })
        })
}

// A workspace only resolves relative names. Never consult the process cwd.
fn safe_path(root: Option<&Path>, path: &str) -> Result<PathBuf, String> {
    use std::path::Component;
    let input = Path::new(path);
    if path.is_empty() || path.ends_with(['/', '\\']) {
        return Err(DENIED.into());
    }
    let target = if input.is_absolute() {
        input.to_owned()
    } else {
        if input.has_root() || matches!(input.components().next(), Some(Component::Prefix(_))) {
            return Err(DENIED.into());
        }
        root.ok_or("无法确定相对路径，请提供本机绝对路径。")?.join(input)
    };
    if !target.is_absolute() {
        return Err(DENIED.into());
    }
    let mut file = PathBuf::new();
    for part in target.components() {
        match part {
            #[cfg(windows)]
            Component::Prefix(p) if matches!(p.kind(), std::path::Prefix::Disk(d) if is_local_drive(d)) => {}
            Component::RootDir => {}
            Component::Normal(name) if name.to_str().is_some_and(valid_part) => {}
            _ => return Err(DENIED.into()),
        }
        file.push(part);
        if matches!(part, Component::Normal(_)) && !plain_entry(&file) {
            return Err(DENIED.into());
        }
    }
    let file = dunce::canonicalize(file).map_err(|_| DENIED)?;
    let name = file
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or(DENIED)?
        .to_ascii_lowercase();
    if !file.is_file() || name.ends_with(".qnote") {
        return Err(DENIED.into());
    }
    Ok(file)
}
#[tauri::command]
pub fn mcp_validate(
    app: AppHandle,
    client: String,
    id: String,
    path: String,
    root: Option<String>,
) -> Result<String, String> {
    SESSION
        .lock()
        .unwrap()
        .as_ref()
        .filter(|s| s.client == client && s.pending.contains_key(&id))
        .ok_or("会话已撤销。")?;
    let file = safe_path(root.as_deref().map(Path::new), &path)?;
    let data = dunce::canonicalize(crate::services::storage::data_root(&app).map_err(|_| DENIED)?)
        .map_err(|_| DENIED)?;
    let side =
        crate::services::annotation_store::annotation_path(&app, &file).map_err(|_| DENIED)?;
    let text = file.to_str().ok_or(DENIED)?;
    let suffix = side
        .to_str()
        .and_then(|s| s.strip_prefix(text))
        .ok_or(DENIED)?;
    if file.starts_with(data)
        || suffix.contains([':', '/', '\\'])
        || text.to_lowercase().ends_with(&suffix.to_lowercase())
        || side.try_exists().unwrap_or(true) && (!plain_entry(&side) || !side.is_file())
        || side.is_symlink()
    {
        return Err(DENIED.into());
    }
    Ok(text.into())
}

// A single bounded request per connection. No pipelining or ambiguous framing.
fn request(socket: &mut TcpStream, host: &str, token: &str) -> Result<Vec<u8>, u16> {
    let deadline = Instant::now() + Duration::from_secs(6);
    let mut r = BufReader::new(socket);
    let mut buf = Vec::new();
    while !buf.ends_with(b"\r\n\r\n") {
        let chunk = r.fill_buf().map_err(|_| 408u16)?;
        if chunk.is_empty() || Instant::now() > deadline {
            return Err(400);
        }
        let n = chunk
            .iter()
            .position(|&b| b == b'\n')
            .map_or(chunk.len(), |i| i + 1);
        if buf.len() + n > 16384 {
            return Err(431);
        }
        buf.extend_from_slice(&chunk[..n]);
        r.consume(n);
    }
    let mut raw = [httparse::EMPTY_HEADER; 64];
    let mut head = httparse::Request::new(&mut raw);
    if !head.parse(&buf).map_err(|_| 400u16)?.is_complete() {
        return Err(400);
    }
    let header = |name: &str| -> Result<Option<&str>, u16> {
        let mut it = head
            .headers
            .iter()
            .filter(|h| h.name.eq_ignore_ascii_case(name));
        let v = it
            .next()
            .map(|h| std::str::from_utf8(h.value))
            .transpose()
            .map_err(|_| 400u16)?;
        if it.next().is_some() {
            return Err(400);
        }
        Ok(v)
    };
    if header("host")? != Some(host)
        || header("origin")?.is_some_and(|v| v != format!("http://{host}"))
    {
        return Err(403);
    }
    if head.path != Some(format!("/mcp/{token}").as_str()) {
        return Err(404);
    }
    if head.method != Some("POST") {
        return Err(405);
    }
    if header("mcp-protocol-version")?.is_some_and(|v| !VERSIONS.contains(&v)) {
        return Err(400);
    }
    if !header("content-type")?.is_some_and(|s| {
        s.split(';')
            .next()
            .unwrap_or("")
            .trim()
            .eq_ignore_ascii_case("application/json")
    }) {
        return Err(415);
    }
    if header("transfer-encoding")?.is_some() {
        return Err(400);
    }
    let n = header("content-length")?
        .ok_or(411u16)?
        .parse::<usize>()
        .map_err(|_| 400u16)?;
    if n > 256 * 1024 {
        return Err(413);
    }
    let mut body = vec![0; n];
    let mut left = &mut body[..];
    while !left.is_empty() {
        let n = r.read(left).map_err(|_| 408u16)?;
        if n == 0 || Instant::now() > deadline {
            return Err(400);
        }
        left = &mut left[n..];
    }
    Ok(body)
}

fn tools() -> Value {
    let make = |name: &str, desc: &str, actions: &[&str], fields: &[&str]| {
        let mut props = json!({"action":{"type":"string","enum":actions},"path":{"type":"string"},"cursor":{"type":"string"}});
        for key in fields {
            props[*key] = json!({"type":"string"});
        }
        json!({"name":name,"description":desc,"inputSchema":{"type":"object","required":["action"],"properties":props,"additionalProperties":false}})
    };
    json!({"tools":[
        make("qe_snapshot","QuickEdit 快照。path 推荐本机绝对路径，action=help 查用法。", &["list","create","read","diff","request_restore","help"], &["name","snapshotId","otherSnapshotId","revision"]),
        make("qe_annotation","QuickEdit 批注。path 推荐本机绝对路径，action=help 查用法。", &["list","get","add","update","resolve","help"], &["annotationId","revision","annotationRevision","quote","prefix","suffix","text","status"])
    ]})
}
fn dispatch(server: &Server, body: Vec<u8>) -> (u16, Option<Value>) {
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return (
            400,
            Some(
                json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}),
            ),
        );
    };
    let id = &msg["id"];
    let error = |code: i32, message: &str| {
        (
            200,
            Some(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})),
        )
    };
    if msg["jsonrpc"] != "2.0" || !msg["method"].is_string() {
        return error(-32600, "Invalid request");
    }
    if msg.get("id").is_none() {
        return (202, None);
    }
    if !id.is_number() && !id.is_string() {
        return error(-32600, "Invalid id");
    }
    let params = &msg["params"];
    let method = msg["method"].as_str().unwrap_or_default();
    let result = match method {
        "initialize" => {
            let version = params["protocolVersion"]
                .as_str()
                .filter(|v| VERSIONS.contains(v))
                .unwrap_or(VERSIONS[0]);
            json!({"protocolVersion":version,"serverInfo":{"name":"QuickEdit","version":env!("CARGO_PKG_VERSION")},"capabilities":{"tools":{},"resources":{}}})
        }
        "ping" => json!({}),
        "tools/list" => tools(),
        "resources/list" => {
            json!({"resources":[{"uri":HELP[0],"name":"快照帮助","mimeType":"text/plain"},{"uri":HELP[1],"name":"批注帮助","mimeType":"text/plain"}]})
        }
        "resources/templates/list" => json!({"resourceTemplates":[]}),
        "tools/call" | "resources/read" => {
            if method == "resources/read" {
                if !params["uri"]
                    .as_str()
                    .is_some_and(|uri| HELP.contains(&uri))
                {
                    return error(-32002, "Resource not found");
                }
            } else {
                let name = &params["name"];
                let action = &params["arguments"]["action"];
                let list = tools();
                let Some(tool) = list["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|tool| tool["name"] == *name)
                else {
                    return error(-32602, "Unknown tool");
                };
                if !tool["inputSchema"]["properties"]["action"]["enum"]
                    .as_array()
                    .unwrap()
                    .contains(action)
                {
                    return error(-32602, "Unknown action");
                }
                let properties = &tool["inputSchema"]["properties"];
                if !params["arguments"].as_object().is_some_and(|args| {
                    args.iter()
                        .all(|(key, value)| properties.get(key).is_some() && value.is_string())
                }) {
                    return error(-32602, "Invalid tool arguments");
                }
            }
            match forward(server, method, params) {
                Ok(v) => v,
                Err(e) => return error(-32000, e),
            }
        }
        _ => return error(-32601, "Method not found"),
    };
    (200, Some(json!({"jsonrpc":"2.0","id":id,"result":result})))
}

fn forward(server: &Server, method: &str, params: &Value) -> Result<Value, &'static str> {
    let id = random_id().map_err(|_| "请求编号生成失败。")?;
    let (tx, rx) = mpsc::channel();
    {
        let mut guard = SESSION.lock().unwrap();
        let session = guard
            .as_mut()
            .filter(|s| !s.draining && s.client == server.client)
            .ok_or("会话已撤销。")?;
        session.pending.insert(id.clone(), tx);
    }
    let event = json!({"id":id,"method":method,"params":params,"client":server.client});
    let result = server
        .app
        .emit_to("main", "qe-mcp", event)
        .map_err(|_| "无法联系编辑器。")
        .and_then(|_| {
            rx.recv_timeout(Duration::from_secs(120))
                .map_err(|_| "请求超时或已撤销。")
        });
    if let Some(session) = SESSION.lock().unwrap().as_mut() {
        session.pending.remove(&id);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_offers_only_two_tools_and_lazy_help() {
        let listing = tools();
        let tools = listing["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 2);
        assert_eq!(tools[0]["name"], "qe_snapshot");
        assert_eq!(tools[1]["name"], "qe_annotation");
        for tool in tools {
            let actions = tool["inputSchema"]["properties"]["action"]["enum"]
                .as_array()
                .unwrap();
            assert!(actions.contains(&json!("help")));
            assert!(!actions.contains(&json!("delete")));
        }
        println!(
            "MCP tools/list result size: {} bytes",
            listing.to_string().len()
        );
    }

    #[test]
    fn resolves_local_documents_across_folders_without_workspace() {
        let base = std::env::temp_dir().join(random_id().unwrap());
        fs::create_dir(&base).unwrap();
        let base = dunce::canonicalize(base).unwrap();
        for folder in ["甲", "乙"] {
            let dir = base.join(folder);
            fs::create_dir(&dir).unwrap();
            let doc = dir.join("config.json");
            fs::write(&doc, folder).unwrap();
            let path = doc.to_str().unwrap();
            assert_eq!(safe_path(None, path).unwrap(), doc);
            assert_eq!(safe_path(Some(&base.join("甲")), path).unwrap(), doc);
            assert_eq!(safe_path(Some(&dir), "config.json").unwrap(), doc);
            fs::remove_file(doc).unwrap();
            fs::remove_dir(dir).unwrap();
        }
        assert!(safe_path(None, "config.json").unwrap_err().contains("绝对路径"));
        fs::remove_dir(base).unwrap();
    }

    #[test]
    fn rejects_unsafe_document_names() {
        let root = std::env::temp_dir().join(random_id().unwrap());
        fs::create_dir(&root).unwrap();
        let root = dunce::canonicalize(root).unwrap();
        for name in ["ok.md", "ok.md.qnote"] {
            fs::write(root.join(name), "test").unwrap();
        }
        assert_eq!(safe_path(Some(&root), "ok.md").unwrap(), root.join("ok.md"));
        for name in [
            "../ok.md",
            r"\\server\share\ok.md",
            r"\\.\NUL",
            r"\\?\C:\ok.md",
            r"C:ok.md",
            "ok.md:hidden",
            "ok.md.qnote",
            "ok.md.",
        ] {
            assert!(safe_path(Some(&root), name).is_err(), "{name}");
        }
        for name in ["CON", "com1.txt", "LPT¹", "nul .md", "a:stream"] {
            assert!(!valid_part(name));
        }
        for name in ["ok.md", "ok.md.qnote"] {
            fs::remove_file(root.join(name)).unwrap();
        }
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn loopback_requires_authorization_and_unambiguous_headers() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let send = |auth: &str, extra: &str| {
            let mut client = TcpStream::connect(&host).unwrap();
            let (mut server, _) = listener.accept().unwrap();
            write!(client,"POST /mcp/{auth} HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\n{extra}Content-Length: 2\r\n\r\n{{}}").unwrap();
            client.shutdown(std::net::Shutdown::Write).unwrap();
            request(&mut server, &host, "test-token")
        };
        assert_eq!(send("test-token", ""), Ok(b"{}".to_vec()));
        assert_eq!(send("wrong", ""), Err(404));
        assert_eq!(
            send("test-token", "Origin: https://example.com\r\n"),
            Err(403)
        );
        assert_eq!(send("test-token", "Host: example.com\r\n"), Err(400));
        assert_eq!(send("test-token", "Content-Length: 3\r\n"), Err(400));
    }
}
