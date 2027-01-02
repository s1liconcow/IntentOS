//! Runs a program that knows nothing about the platform (spec section 5.10).
//!
//! Its disk is a volume in object storage, which `volumed` presents as a block device. The program runs
//! once for each request, over CGI, in namespaces of its own: no network, no other files, no way to gain
//! rights. A page is shown with the disk read-only, so nothing can change without a command in the ledger.

use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use stack_log::{hex, sha256};
use stack_runtime::Wrap;
use std::collections::BTreeMap;
use std::ffi::CString;
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Whoever this is, they own nothing outside the program's disk.
const USER: u32 = 1000;
/// Longer pages than this are cut off as a failure.
const LONGEST: u64 = 4 << 20;

pub struct Program {
    pub wrap: Wrap,
    /// Holds root.tar.gz, disk.img.gz, items.json and volumed, and then a file named `ready`. It may arrive late.
    files: PathBuf,
    work: PathBuf,
    store: String,
    disk: Mutex<Option<Disk>>,
}

struct Disk {
    volumed: Child,
    fuse: PathBuf,
    mount: PathBuf,
}

/// What the program answered.
pub struct Reply {
    pub status: u16,
    pub kind: String,
    pub location: Option<String>,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn json(&self) -> Value {
        let text = std::str::from_utf8(&self.body).ok();
        json!({ "status": self.status, "type": self.kind, "location": self.location, "text": text, "hex": text.is_none().then(|| hex(&self.body)) })
    }
}

impl Drop for Disk {
    fn drop(&mut self) {
        // The other way round would try to save what's left, and another node may own the disk by now.
        let _ = self.volumed.kill();
        let _ = self.volumed.wait();
        for path in [&self.mount, &self.fuse] {
            let path = c(path);
            // SAFETY: a system call on a path this process made.
            unsafe { libc::umount2(path.as_ptr(), libc::MNT_DETACH) };
        }
    }
}

fn c(path: impl AsRef<Path>) -> CString {
    CString::new(path.as_ref().as_os_str().as_bytes()).expect("no path here holds a zero byte")
}
fn sh(program: &str, args: &[&str]) -> Result<()> {
    let out = Command::new(program).args(args).output().with_context(|| program.to_string())?;
    ensure!(out.status.success(), "{program} {}: {}", args.join(" "), String::from_utf8_lossy(&out.stderr).trim());
    Ok(())
}
fn encode(form: &BTreeMap<String, String>) -> String {
    let mut out = String::new();
    for (k, v) in form {
        if !out.is_empty() {
            out.push('&');
        }
        for (i, part) in [k, v].into_iter().enumerate() {
            if i == 1 {
                out.push('=');
            }
            for b in part.bytes() {
                if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { out.push(b as char) } else { out.push_str(&format!("%{b:02X}")) }
            }
        }
    }
    out
}

impl Program {
    pub fn new(wrap: Wrap, files: PathBuf, work: PathBuf, store: String) -> Program {
        Program { wrap, files, work, store, disk: Mutex::new(None) }
    }
    pub fn arrived(&self) -> bool {
        self.files.join("ready").exists()
    }
    pub fn running(&self) -> bool {
        self.disk.lock().unwrap().is_some()
    }
    /// The same, without waiting. None while the program is starting or answering.
    pub fn quick(&self) -> Option<bool> {
        self.disk.try_lock().ok().map(|d| d.is_some())
    }
    /// Lets go of the disk, without saving anything.
    pub fn stop(&self) {
        *self.disk.lock().unwrap() = None;
    }

    /// Unpacks the program and `volumed`, once.
    fn unpack(&self) -> Result<PathBuf> {
        let root = self.work.join("root");
        if !root.join("unpacked").exists() {
            std::fs::create_dir_all(&root)?;
            let text = |p: &Path| p.to_str().map(String::from).context("a path that isn't text");
            sh("tar", &["-xzf", &text(&self.files.join("root.tar.gz"))?, "-C", &text(&root)?])?;
            std::fs::copy(self.files.join("volumed"), self.work.join("volumed"))?;
            sh("chmod", &["755", &text(&self.work.join("volumed"))?])?;
            for dir in ["dev", "tmp", self.wrap.data.trim_start_matches('/')] {
                std::fs::create_dir_all(root.join(dir))?;
            }
            for file in ["dev/null", "dev/urandom", "unpacked"] {
                std::fs::write(root.join(file), "")?;
            }
        }
        Ok(root)
    }

    fn volumed(&self, volume: &str) -> Command {
        let mut cmd = Command::new(self.work.join("volumed"));
        cmd.args(["--store", &self.store, "--bucket", "stack", "--volume", volume]);
        cmd
    }

    /// Moves in: copies the old server's disk to a new volume. Returns what the ledger should say about it.
    pub fn import(&self, volume: &str) -> Result<Value> {
        self.unpack()?;
        let image = self.work.join("disk.img");
        let out = std::fs::File::create(&image)?;
        let done = Command::new("gzip").arg("-dc").arg(self.files.join("disk.img.gz")).stdout(out).status()?;
        ensure!(done.success(), "the disk image didn't unpack");
        let made = self.volumed(volume).arg("--import").arg(&image).stderr(Stdio::inherit()).output();
        let _ = std::fs::remove_file(&image);
        let made = made?;
        ensure!(made.status.success(), "the disk image wasn't copied");
        let items: Value = serde_json::from_slice(&std::fs::read(self.files.join("items.json"))?)?;
        Ok(json!({ "disk": serde_json::from_slice::<Value>(&made.stdout)?, "items": items }))
    }

    /// Opens the disk, which shuts out any node that had it open before, and mounts it.
    pub fn start(&self, volume: &str) -> Result<()> {
        let mut slot = self.disk.lock().unwrap();
        if slot.is_some() {
            return Ok(());
        }
        let root = self.unpack()?;
        let (fuse, mount) = (self.work.join("fuse"), self.work.join("disk"));
        std::fs::create_dir_all(&fuse)?;
        std::fs::create_dir_all(&mount)?;
        let volumed = self.volumed(volume).arg("--mount").arg(&fuse).stdin(Stdio::null()).spawn()?;
        // From here on, dropping it cleans up.
        let mut disk = Disk { volumed, fuse, mount };
        let until = Instant::now() + Duration::from_secs(30);
        while !disk.fuse.join("disk").exists() {
            if let Some(end) = disk.volumed.try_wait()? {
                bail!("volumed stopped: {end}");
            }
            ensure!(Instant::now() < until, "the disk didn't open");
            std::thread::sleep(Duration::from_millis(20));
        }
        let text = |p: PathBuf| p.to_str().map(String::from).context("a path that isn't text");
        let (from, to) = (text(disk.fuse.join("disk"))?, text(disk.mount.clone())?);
        // ext4 replays its own journal here, as it would after any power cut.
        sh("mount", &["-t", "ext4", "-o", "loop,noatime,nosuid,nodev,noexec", &from, &to])?;
        sh("chown", &["-R", &format!("{USER}:{USER}"), &to])?;
        // The program may have its own recovery to do, and it can't with the disk read-only.
        let first = self.wrap.pages.first().context("the app has no pages")?;
        let reply = self.exec(&disk, &root, "setup", "GET", &first.path, "", b"", true)?;
        ensure!(reply.status < 500, "the app answered {}", reply.status);
        disk.sync()?;
        *slot = Some(disk);
        Ok(())
    }

    /// Shows a page. Nothing the program does while making it can reach the disk.
    pub fn page(&self, account: &str, path: &str, query: &str) -> Result<Reply> {
        let slot = self.disk.lock().unwrap();
        let disk = slot.as_ref().context("the app isn't running here")?;
        self.exec(disk, &self.work.join("root"), account, "GET", path, query, b"", false)
    }

    /// Sends a form, and waits until everything it wrote is in object storage. Says what the ledger should.
    pub fn send(&self, account: &str, path: &str, form: &BTreeMap<String, String>) -> Value {
        let begun = Instant::now();
        let mut slot = self.disk.lock().unwrap();
        let Some(disk) = slot.as_ref() else {
            return json!({ "state": "failed", "why": "the app wasn't running, so it never saw this" });
        };
        let run = || -> Result<(Reply, Value)> {
            let before = disk.status()?;
            let reply = self.exec(disk, &self.work.join("root"), account, "POST", path, "", encode(form).as_bytes(), true);
            // Whatever it answered, what it wrote has to be safe before anyone hears about it.
            disk.sync()?;
            let after = disk.status()?;
            let grew = |k: &str| after[k].as_i64().unwrap_or(0) - before[k].as_i64().unwrap_or(0);
            Ok((reply?, json!({ "bytes": grew("bytes"), "flushes": grew("flushes"), "digest": after["digest"] })))
        };
        let (reply, wrote) = match run() {
            Ok(done) => done,
            Err(e) => {
                // It may have changed something before it failed. The disk is opened again, from what was saved.
                println!("the app: {e:#}");
                *slot = None;
                return json!({ "state": "unknown", "why": format!("{e:#}"), "ms": begun.elapsed().as_millis() as i64 });
            }
        };
        // It says yes by redirecting to the item's page.
        let kind = &self.wrap.item;
        let item = reply.location.as_deref().and_then(|l| l.split_once(&kind.page)).map(|(_, id)| id).filter(|id| {
            reply.status == 302 && (6..=60).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
        });
        let ms = begun.elapsed().as_millis() as i64;
        match item {
            Some(id) => json!({ "state": "done", "status": reply.status, "item": format!("{}_{id}", kind.kind), "page": format!("{}{id}", kind.page), "disk": wrote, "ms": ms }),
            None => json!({ "state": "failed", "status": reply.status, "why": "the app didn't accept it", "answer": sha256(&reply.body), "disk": wrote, "ms": ms }),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn exec(&self, disk: &Disk, root: &Path, account: &str, method: &str, path: &str, query: &str, body: &[u8], writable: bool) -> Result<Reply> {
        let (program, args) = self.wrap.run.split_first().context("the manifest doesn't say what to run")?;
        let mut cmd = Command::new(program);
        cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).env_clear().envs([
            ("GATEWAY_INTERFACE", "CGI/1.1"), ("SERVER_PROTOCOL", "HTTP/1.0"), ("SERVER_NAME", "desk"), ("HTTP_HOST", "desk"), ("SCRIPT_NAME", ""),
            ("REMOTE_ADDR", "127.0.0.1"), ("HTTP_USER_AGENT", "Mozilla/5.0"), ("CONTENT_TYPE", "application/x-www-form-urlencoded"),
            ("HOME", self.wrap.data.as_str()), ("REMOTE_USER", account), ("REQUEST_METHOD", method), ("PATH_INFO", path), ("QUERY_STRING", query),
        ]);
        cmd.env("CONTENT_LENGTH", body.len().to_string());
        cmd.env("REQUEST_URI", if query.is_empty() { path.to_string() } else { format!("{path}?{query}") });
        let (root, data) = (root.to_path_buf(), root.join(self.wrap.data.trim_start_matches('/')));
        let jail = Jail {
            binds: vec![
                (c(&root), c(&root), true),
                (c(&disk.mount), c(&data), !writable),
                (c("/dev/null"), c(root.join("dev/null")), false),
                (c("/dev/urandom"), c(root.join("dev/urandom")), false),
            ],
            tmp: c(root.join("tmp")),
            root: c(&root),
        };
        // SAFETY: `enter` makes only system calls, on memory that was ready before the fork.
        unsafe { cmd.pre_exec(move || jail.enter()) };
        let mut child = cmd.spawn().with_context(|| format!("starting {program}"))?;
        let (mut stdin, stdout) = (child.stdin.take().context("stdin")?, child.stdout.take().context("stdout")?);
        let body = body.to_vec();
        std::thread::spawn(move || drop(stdin.write_all(&body)));
        let (tell, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut out = Vec::new();
            let read = stdout.take(LONGEST).read_to_end(&mut out);
            let _ = tell.send(read.map(|_| out));
        });
        let heard = heard.recv_timeout(Duration::from_secs(self.wrap.timeout_s));
        if heard.is_err() {
            let _ = child.kill();
        }
        let end = child.wait()?;
        let out = heard.map_err(|_| anyhow::anyhow!("the app took longer than {} seconds, so it was stopped", self.wrap.timeout_s))??;
        ensure!(end.success(), "the app stopped with {}", end.signal().map_or(format!("code {}", end.code().unwrap_or(-1)), |s| format!("signal {s}")));
        parse(&out)
    }
}

/// CGI's answer: header lines, a blank one, and the page.
fn parse(out: &[u8]) -> Result<Reply> {
    let (at, skip) = [(b"\r\n\r\n".as_slice(), 4), (b"\n\n", 2)]
        .into_iter()
        .filter_map(|(end, n)| out.windows(n).position(|w| w == end).map(|at| (at, n)))
        .min()
        .context("the app's answer has no headers")?;
    let mut reply = Reply { status: 200, kind: "text/html".into(), location: None, body: out[at + skip..].to_vec() };
    for line in String::from_utf8_lossy(&out[..at]).lines() {
        let Some((name, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "status" => reply.status = value.split(' ').next().and_then(|s| s.parse().ok()).context("the app's status")?,
            "content-type" => reply.kind = value.into(),
            // Only the path matters. The app doesn't know its own address.
            "location" => reply.location = Some(value.split_once("://").map_or(value, |(_, r)| r.find('/').map_or("/", |i| &r[i..])).into()),
            _ => {}
        }
    }
    Ok(reply)
}

impl Disk {
    fn status(&self) -> Result<Value> {
        let v: Value = serde_json::from_slice(&std::fs::read(self.fuse.join("status"))?)?;
        ensure!(v["failed"] == json!(false), "object storage didn't take what the app wrote");
        Ok(v)
    }
    fn sync(&self) -> Result<()> {
        let dir = std::fs::File::open(&self.mount)?;
        // SAFETY: the descriptor is open for as long as the call takes.
        ensure!(unsafe { libc::syncfs(dir.as_raw_fd()) } == 0, "saving the app's disk: {}", std::io::Error::last_os_error());
        Ok(())
    }
}

struct Jail {
    /// From, to, and whether it's read-only there.
    binds: Vec<(CString, CString, bool)>,
    tmp: CString,
    root: CString,
}

impl Jail {
    /// Runs in the child, between fork and exec.
    fn enter(&self) -> std::io::Result<()> {
        let ok = |r: libc::c_int| if r == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) };
        let none = std::ptr::null();
        // SAFETY: system calls on strings that `self` keeps alive.
        unsafe {
            ok(libc::unshare(libc::CLONE_NEWNS | libc::CLONE_NEWNET | libc::CLONE_NEWIPC | libc::CLONE_NEWUTS))?;
            ok(libc::mount(none, c"/".as_ptr(), none, libc::MS_REC | libc::MS_PRIVATE, none.cast()))?;
            for (from, to, read_only) in &self.binds {
                ok(libc::mount(from.as_ptr(), to.as_ptr(), none, libc::MS_BIND, none.cast()))?;
                if *read_only {
                    let flags = libc::MS_REMOUNT | libc::MS_BIND | libc::MS_RDONLY | libc::MS_NOSUID | libc::MS_NODEV;
                    ok(libc::mount(none, to.as_ptr(), none, flags, none.cast()))?;
                }
            }
            let flags = libc::MS_NOSUID | libc::MS_NODEV | libc::MS_NOEXEC;
            ok(libc::mount(c"tmpfs".as_ptr(), self.tmp.as_ptr(), c"tmpfs".as_ptr(), flags, c"size=4m,mode=1777".as_ptr().cast()))?;
            ok(libc::chroot(self.root.as_ptr()))?;
            ok(libc::chdir(c"/".as_ptr()))?;
            for (what, most) in [(libc::RLIMIT_CPU, 20), (libc::RLIMIT_AS, 256 << 20), (libc::RLIMIT_FSIZE, 64 << 20), (libc::RLIMIT_CORE, 0), (libc::RLIMIT_NOFILE, 64)] {
                let limit = libc::rlimit { rlim_cur: most, rlim_max: most };
                ok(libc::setrlimit(what, &limit))?;
            }
            ok(libc::setgroups(0, std::ptr::null()))?;
            ok(libc::setgid(USER))?;
            ok(libc::setuid(USER))?;
            ok(libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_form_is_encoded_and_an_answer_is_read() {
        let form = BTreeMap::from([("a".to_string(), "x & y=é\n".to_string()), ("b".into(), "".into())]);
        assert_eq!(encode(&form), "a=x%20%26%20y%3D%C3%A9%0A&b=");
        let r = parse(b"Status: 302 Moved\r\nLocation: http://desk/tktview/abc123\r\nContent-Type: text/html\r\n\r\n<p>\n\nhi").unwrap();
        assert_eq!((r.status, r.location.as_deref(), r.body.as_slice()), (302, Some("/tktview/abc123"), b"<p>\n\nhi".as_slice()));
        assert!(parse(b"no headers").is_err());
    }
}
