//! On-disk receipt for an inert Workshop payload. An authenticated short
//! header carries the digest and record count, while identities stay on disk.
use super::{stream, Record, INVALID};
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, Write},
    path::Path,
};

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub(crate) struct IndexInfo {
    pub digest: String,
    pub records: u64,
    pub payload: crate::workshop_file::FileIdentity,
}

impl IndexInfo {
    pub(crate) fn looks_valid(&self) -> bool {
        self.records > 0
            && self.digest.len() == 64
            && self.digest.bytes().all(|c| c.is_ascii_hexdigit())
    }
}

pub(crate) fn write(
    cache: &Path,
    root: &Path,
    path: &Path,
    extra: impl FnOnce(&IndexInfo) -> Result<u64, String>,
) -> Result<(IndexInfo, crate::workshop_scene_copy::DiskReservation), String> {
    let mut required = 0u64;
    let count = stream(root, |record, _| {
        let line = serde_json::to_vec(&record).map_err(|_| INVALID)?;
        required = required.checked_add(line.len() as u64 + 1).ok_or(INVALID)?;
        Ok(())
    })?;
    if count == 0 {
        return Err(INVALID.into());
    }
    let pending = IndexInfo {
        digest: "0".repeat(64),
        records: count,
        payload: crate::workshop_file::directory_identity(root).map_err(|_| INVALID)?,
    };
    let charge = required.checked_add(extra(&pending)?).ok_or(INVALID)?;
    let reserved = crate::workshop_scene_copy::DiskReservation::reserve_metadata(
        cache,
        path.parent().ok_or(INVALID)?,
        charge,
    )?;
    let mut index = OpenOptions::new()
        .create_new(true)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|_| INVALID)?;
    let mut written = 0u64;
    let recorded = stream(root, |record, _| {
        let line = serde_json::to_vec(&record).map_err(|_| INVALID)?;
        written = written.checked_add(line.len() as u64 + 1).ok_or(INVALID)?;
        if written > required {
            return Err(INVALID.into());
        }
        index
            .write_all(&line)
            .and_then(|_| index.write_all(b"\n"))
            .map_err(|_| INVALID)?;
        Ok(())
    })?;
    if recorded != count || written != required {
        return Err(INVALID.into());
    }
    index.sync_all().map_err(|_| INVALID)?;
    Ok((
        IndexInfo {
            digest: digest(&mut index)?,
            ..pending
        },
        reserved,
    ))
}

fn digest(file: &mut File) -> Result<String, String> {
    file.rewind().map_err(|_| INVALID)?;
    let mut digest = ring::digest::Context::new(&ring::digest::SHA256);
    let mut bytes = [0u8; 65536];
    loop {
        let read = file.read(&mut bytes).map_err(|_| INVALID)?;
        if read == 0 {
            break;
        }
        digest.update(&bytes[..read]);
    }
    file.rewind().map_err(|_| INVALID)?;
    Ok(digest
        .finish()
        .as_ref()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

// One Windows extended path is at most 32,767 UTF-16 code units. Six
// JSON bytes per unit plus the fixed identity fields bounds only one record,
// not the package files, number of records, or disk footprint.
const MAX_RECORD: u64 = 32767 * 6 + 1024;

pub(crate) fn visit(
    path: &Path,
    info: &IndexInfo,
    mut f: impl FnMut(Record) -> Result<(), String>,
) -> Result<(), String> {
    let mut file = crate::workshop_file::open(path)?;
    if digest(&mut file)? != info.digest {
        return Err(INVALID.into());
    }
    let mut input = BufReader::new(file);
    let mut line = Vec::new();
    let mut count = 0u64;
    loop {
        line.clear();
        let read = (&mut input)
            .take(MAX_RECORD + 1)
            .read_until(b'\n', &mut line)
            .map_err(|_| INVALID)?;
        if read == 0 {
            break;
        }
        if read as u64 > MAX_RECORD || !line.ends_with(b"\n") {
            return Err(INVALID.into());
        }
        let record: Record = serde_json::from_slice(&line).map_err(|_| INVALID)?;
        if !super::local_name(&record.path) {
            return Err(INVALID.into());
        }
        count = count.checked_add(1).ok_or(INVALID)?;
        if count > info.records {
            return Err(INVALID.into());
        }
        f(record)?;
    }
    if count != info.records {
        return Err(INVALID.into());
    }
    Ok(())
}

/// After a committed partial cleanup the directory may contain only the held
/// metadata. Checking presence never authorizes deletion of unknown siblings.
pub(crate) fn absent(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
}
