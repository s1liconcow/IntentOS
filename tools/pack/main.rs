//! Turns an app's core module into a component and compiles it ahead of time, so that nodes carry
//! Wasmtime's runtime but not its compiler.  pack <module.wasm> <target> <out.cwasm>

use wasmtime::{Config, Engine};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [module, target, out] = &args[..] else { return Err("pack <module.wasm> <target> <out.cwasm>".into()) };
    let component = wit_component::ComponentEncoder::default().module(&std::fs::read(module)?)?.validate(true).encode()?;
    let mut config = Config::new();
    // These must match crates/runtime.
    config.target(target)?.epoch_interruption(true).cranelift_nan_canonicalization(true);
    std::fs::write(out, Engine::new(&config)?.precompile_component(&component)?)?;
    Ok(())
}
