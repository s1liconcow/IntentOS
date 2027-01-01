//! `volumed`: a disk that lives in object storage, for an app that can only write to a file system.
//!
//! The volume and its journal are s3-append-proxy's `append-nbd`. On a server, its nbdkit plugin exports
//! the volume over NBD. The browser's kernel has no NBD client, so here the volume is one file in a
//! FUSE mount, which the node attaches as a loop device. Either way it's an ordinary block device with
//! a write cache: a write may be lost until the flush after it returns, and never afterwards.

use anyhow::{Context, Result, ensure};
use append_nbd::Volume;
use append_proxy::server::{Args as ProxyArgs, Embedded};
use clap::Parser;
use fuser::{
    Config, Errno, FileAttr, FileHandle, FileType, Filesystem, Generation, INodeNo, LockOwner, MountOption, OpenFlags, ReplyAttr, ReplyData,
    ReplyDirectory, ReplyEmpty, ReplyEntry, ReplyWrite, Request, WriteFlags,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::io::Read;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};
use tokio::runtime::Handle;

const PAGE: usize = 4096;
/// Pages held back before they're written without waiting for a flush.
const HOLD: usize = 512;
const NAMESPACE: &str = "legacy";

#[derive(Parser)]
struct Args {
    /// The object store, such as http://10.9.9.9
    #[arg(long)]
    store: String,
    #[arg(long)]
    bucket: String,
    #[arg(long)]
    volume: String,
    /// Makes the volume from this disk image, and exits.
    #[arg(long)]
    import: Option<PathBuf>,
    /// Where to mount the folder that holds `disk` and `status`.
    #[arg(long, required_unless_present = "import")]
    mount: Option<PathBuf>,
}

fn main() -> Result<()> {
    let args = Args::parse();
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    // SAFETY: plain system calls. If the node dies, this goes too.
    unsafe { libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) };
    if args.store.starts_with("http://") {
        // A stand-in store doesn't check signatures, but the S3 client insists on making them.
        // SAFETY: nothing else is running yet.
        unsafe {
            std::env::set_var("AWS_ACCESS_KEY_ID", "none");
            std::env::set_var("AWS_SECRET_ACCESS_KEY", "none");
        }
    }
    let proxy = ProxyArgs::parse_from([
        "append-proxy", "--listen", "127.0.0.1:0", "--allow-http", "--bucket", &args.bucket, "--endpoint", &args.store, "--prefix", "volumes",
    ]);
    let volume = rt.block_on(async {
        let service = Embedded::open(proxy, Duration::from_secs(20)).await?;
        let client = service.client();
        let open = |size| Volume::open(client.clone(), NAMESPACE, &args.volume, size, 16 << 20, Duration::from_micros(200));
        if let Some(image) = &args.import {
            let mut bytes = Vec::new();
            std::fs::File::open(image)?.read_to_end(&mut bytes).context("the disk image")?;
            let volume = open(Some(bytes.len() as u64)).await?;
            let chunks = bytes.chunks(128 << 10).enumerate().filter(|(_, c)| c.iter().any(|b| *b != 0));
            let writes = chunks.map(|(i, c)| volume.write_at((i * (128 << 10)) as u64, c));
            futures::future::try_join_all(writes).await?;
            volume.flush().await?;
            println!("{}", json!({ "volume": args.volume, "bytes": bytes.len(), "sha256": hex(&Sha256::digest(&bytes)) }));
            return Ok(None);
        }
        Ok::<_, anyhow::Error>(Some(open(None).await?))
    })?;
    let Some(volume) = volume else { return Ok(()) };
    let mount = args.mount.expect("clap requires it");
    std::fs::create_dir_all(&mount)?;
    ensure!((volume.size() as usize).is_multiple_of(PAGE), "the volume isn't a whole number of pages");
    let disk = Disk { io: rt.handle().clone(), state: Mutex::new(State { volume, dirty: BTreeMap::new(), failed: false, writes: 0, bytes: 0, flushes: 0, digest: [0; 32] }) };
    let mut config = Config::default();
    config.mount_options.extend([MountOption::FSName("volumed".into()), MountOption::NoDev, MountOption::NoSuid, MountOption::NoExec]);
    let session = fuser::Session::new(disk, &mount, &config)?.spawn()?;
    // The volume's writer runs on this thread. FUSE's thread waits for it.
    rt.block_on(async {
        let ended = tokio::task::spawn_blocking(move || session.join());
        ended.await.context("the disk's thread")?.context("the disk's mount")
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

struct State {
    volume: Volume,
    /// The write cache. Pages here haven't reached object storage.
    dirty: BTreeMap<u64, Vec<u8>>,
    /// After one failed write the disk can't be trusted, so everything fails from then on.
    failed: bool,
    writes: u64,
    bytes: u64,
    flushes: u64,
    /// Runs over every page sent to object storage since the disk was opened, in order.
    digest: [u8; 32],
}

impl State {
    async fn page(&self, n: u64) -> Result<Vec<u8>> {
        if let Some(p) = self.dirty.get(&n) {
            return Ok(p.clone());
        }
        let mut page = vec![0; PAGE];
        self.volume.read_at(n * PAGE as u64, &mut page).await?;
        Ok(page)
    }

    async fn read(&self, offset: u64, size: usize) -> Result<Vec<u8>> {
        let size = size.min(self.volume.size().saturating_sub(offset) as usize);
        let mut out = vec![0; size];
        if size == 0 {
            return Ok(out);
        }
        self.volume.read_at(offset, &mut out).await?;
        let end = offset + size as u64;
        for (n, page) in self.dirty.range(offset / PAGE as u64..end.div_ceil(PAGE as u64)) {
            let at = n * PAGE as u64;
            let (from, to) = (at.max(offset), (at + PAGE as u64).min(end));
            out[(from - offset) as usize..(to - offset) as usize].copy_from_slice(&page[(from - at) as usize..(to - at) as usize]);
        }
        Ok(out)
    }

    async fn write(&mut self, mut offset: u64, mut data: &[u8]) -> Result<()> {
        ensure!(offset + data.len() as u64 <= self.volume.size(), "a write past the end");
        self.writes += 1;
        while !data.is_empty() {
            let (n, at) = (offset / PAGE as u64, (offset % PAGE as u64) as usize);
            let take = data.len().min(PAGE - at);
            let mut page = if take == PAGE { vec![0; PAGE] } else { self.page(n).await? };
            page[at..at + take].copy_from_slice(&data[..take]);
            self.dirty.insert(n, page);
            (offset, data) = (offset + take as u64, &data[take..]);
        }
        if self.dirty.len() >= HOLD { self.send().await } else { Ok(()) }
    }

    /// Sends the write cache as a few long runs. No two overlap, so their order doesn't matter.
    async fn send(&mut self) -> Result<()> {
        if self.dirty.is_empty() {
            return Ok(());
        }
        let mut runs: Vec<(u64, Vec<u8>)> = Vec::new();
        for (n, page) in &self.dirty {
            let at = n * PAGE as u64;
            let mut h = Sha256::new();
            h.update(self.digest);
            h.update(at.to_be_bytes());
            h.update(page);
            self.digest = h.finalize().into();
            self.bytes += PAGE as u64;
            match runs.last_mut() {
                Some((start, run)) if *start + run.len() as u64 == at => run.extend_from_slice(page),
                _ => runs.push((at, page.clone())),
            }
        }
        futures::future::try_join_all(runs.iter().map(|(at, run)| self.volume.write_at(*at, run))).await?;
        self.dirty.clear();
        Ok(())
    }

    async fn flush(&mut self) -> Result<()> {
        self.flushes += 1;
        self.send().await?;
        self.volume.flush().await
    }

    fn status(&self) -> String {
        let s = json!({ "failed": self.failed, "writes": self.writes, "flushes": self.flushes, "bytes": self.bytes, "digest": hex(&self.digest) });
        format!("{s}\n")
    }
}

struct Disk {
    io: Handle,
    state: Mutex<State>,
}

const TTL: Duration = Duration::from_secs(3600);
const DISK: u64 = 2;
const STATUS: u64 = 3;

impl Disk {
    fn attr(&self, ino: u64) -> Option<(Duration, FileAttr)> {
        let state = self.state.lock().unwrap();
        let (kind, perm, size, ttl) = match ino {
            1 => (FileType::Directory, 0o700, 0, TTL),
            DISK => (FileType::RegularFile, 0o600, state.volume.size(), TTL),
            STATUS => (FileType::RegularFile, 0o400, state.status().len() as u64, Duration::ZERO),
            _ => return None,
        };
        let t = UNIX_EPOCH;
        let (blocks, nlink, blksize) = (size.div_ceil(512), 1, PAGE as u32);
        Some((ttl, FileAttr { ino: INodeNo(ino), size, blocks, atime: t, mtime: t, ctime: t, crtime: t, kind, perm, nlink, uid: 0, gid: 0, rdev: 0, blksize, flags: 0 }))
    }

    /// Runs one step, and stops the disk for good if it fails.
    fn step<T>(&self, f: impl AsyncFnOnce(&mut State) -> Result<T>) -> Result<T, Errno> {
        let mut state = self.state.lock().unwrap();
        if state.failed {
            return Err(Errno::EIO);
        }
        self.io.block_on(f(&mut state)).map_err(|e| {
            eprintln!("volumed: {e:#}");
            state.failed = true;
            Errno::EIO
        })
    }
}

impl Filesystem for Disk {
    fn lookup(&self, _: &Request, parent: INodeNo, name: &OsStr, reply: ReplyEntry) {
        let ino = match (u64::from(parent), name.to_str()) {
            (1, Some("disk")) => DISK,
            (1, Some("status")) => STATUS,
            _ => return reply.error(Errno::ENOENT),
        };
        let (ttl, attr) = self.attr(ino).expect("both exist");
        reply.entry(&ttl, &attr, Generation(0));
    }

    fn getattr(&self, _: &Request, ino: INodeNo, _: Option<FileHandle>, reply: ReplyAttr) {
        match self.attr(ino.into()) {
            Some((ttl, attr)) => reply.attr(&ttl, &attr),
            None => reply.error(Errno::ENOENT),
        }
    }

    fn readdir(&self, _: &Request, _: INodeNo, _: FileHandle, offset: u64, mut reply: ReplyDirectory) {
        let all = [(1, FileType::Directory, "."), (1, FileType::Directory, ".."), (DISK, FileType::RegularFile, "disk"), (STATUS, FileType::RegularFile, "status")];
        for (i, (ino, kind, name)) in all.into_iter().enumerate().skip(offset as usize) {
            if reply.add(INodeNo(ino), i as u64 + 1, kind, name) {
                break;
            }
        }
        reply.ok();
    }

    fn read(&self, _: &Request, ino: INodeNo, _: FileHandle, offset: u64, size: u32, _: OpenFlags, _: Option<LockOwner>, reply: ReplyData) {
        if u64::from(ino) == STATUS {
            let text = self.state.lock().unwrap().status();
            return reply.data(text.as_bytes().get(offset as usize..).unwrap_or_default());
        }
        match self.step(async |s| s.read(offset, size as usize).await) {
            Ok(bytes) => reply.data(&bytes),
            Err(e) => reply.error(e),
        }
    }

    fn write(&self, _: &Request, _: INodeNo, _: FileHandle, offset: u64, data: &[u8], _: WriteFlags, _: OpenFlags, _: Option<LockOwner>, reply: ReplyWrite) {
        match self.step(async |s| s.write(offset, data).await) {
            Ok(()) => reply.written(data.len() as u32),
            Err(e) => reply.error(e),
        }
    }

    fn fsync(&self, _: &Request, _: INodeNo, _: FileHandle, _: bool, reply: ReplyEmpty) {
        match self.step(async |s| s.flush().await) {
            Ok(()) => reply.ok(),
            Err(e) => reply.error(e),
        }
    }
}
