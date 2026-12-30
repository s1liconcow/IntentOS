//! Object storage over the S3 API. Nothing here knows that the store may be a browser tab.

use bytes::Bytes;
use object_store::aws::{AmazonS3, AmazonS3Builder};
use object_store::path::Path;
use object_store::{
    ClientOptions, Error, ObjectStore, ObjectStoreExt, PutMode, PutOptions, PutResult, RetryConfig, UpdateVersion,
};
use stack_cell::{Etag, LogStore, StoreError};
use std::time::Duration;
use tokio::runtime::Handle;

pub struct S3 {
    store: AmazonS3,
    io: Handle,
}

impl S3 {
    pub fn new(endpoint: &str, bucket: &str, io: Handle) -> anyhow::Result<S3> {
        let client = ClientOptions::new().with_allow_http(true).with_timeout(Duration::from_secs(5));
        // The guest has no CA certificates, and plain HTTP to a stand-in store doesn't need any.
        let client = if endpoint.starts_with("http://") { client.with_no_system_certificates(true) } else { client };
        let store = AmazonS3Builder::new()
            .with_endpoint(endpoint)
            .with_bucket_name(bucket)
            .with_region("local")
            .with_skip_signature(true)
            .with_client_options(client)
            // The cell decides what to do about an unknown outcome, not the client library.
            .with_retry(RetryConfig { max_retries: 0, ..Default::default() })
            .build()?;
        Ok(S3 { store, io })
    }

    fn put(&self, key: &str, body: Bytes, mode: PutMode) -> Result<Etag, StoreError> {
        let options = PutOptions { mode, ..Default::default() };
        let done: Result<PutResult, Error> = self.io.block_on(self.store.put_opts(&Path::from(key), body.into(), options));
        match done {
            Ok(r) => r.e_tag.map(Etag).ok_or(StoreError::Unknown("no etag".into())),
            Err(Error::AlreadyExists { .. }) => Err(StoreError::Exists),
            Err(Error::Precondition { .. } | Error::NotFound { .. }) => Err(StoreError::Mismatch),
            Err(e) => Err(StoreError::Unknown(e.to_string())),
        }
    }
}

impl LogStore for S3 {
    fn create(&self, key: &str, body: Bytes) -> Result<Etag, StoreError> {
        self.put(key, body, PutMode::Create)
    }
    fn replace(&self, key: &str, body: Bytes, etag: &Etag) -> Result<Etag, StoreError> {
        self.put(key, body, PutMode::Update(UpdateVersion { e_tag: Some(etag.0.clone()), version: None }))
    }
    fn get(&self, key: &str) -> Result<Option<(Bytes, Etag)>, StoreError> {
        let unknown = |e: Error| StoreError::Unknown(e.to_string());
        self.io.block_on(async {
            match self.store.get(&Path::from(key)).await {
                Err(Error::NotFound { .. }) => Ok(None),
                Err(e) => Err(unknown(e)),
                Ok(found) => {
                    let etag = found.meta.e_tag.clone().ok_or(StoreError::Unknown("no etag".into()))?;
                    Ok(Some((found.bytes().await.map_err(unknown)?, Etag(etag))))
                }
            }
        })
    }
}
