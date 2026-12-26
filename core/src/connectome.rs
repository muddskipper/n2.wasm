//! Connectome data: loaded from the compact binary produced by
//! `tools/build_connectome.py` (layout documented there).

pub const N_NEURONS: usize = 302;

/// Compressed sparse rows. Row = postsynaptic neuron, `col` = presynaptic.
#[derive(Clone, Debug, Default)]
pub struct Csr {
    pub row_ptr: Vec<u32>,
    pub col: Vec<u32>,
    pub w: Vec<f32>,
}

impl Csr {
    pub fn row(&self, i: usize) -> std::ops::Range<usize> {
        self.row_ptr[i] as usize..self.row_ptr[i + 1] as usize
    }
}

/// Neuromuscular junction. `muscle` = `segment*2 + (0 dorsal | 1 ventral)`, 0..48.
#[derive(Clone, Copy, Debug)]
pub struct NmjEdge {
    pub neuron: u16,
    pub muscle: u16,
    pub w: f32,
}

#[derive(Clone, Debug)]
pub struct Connectome {
    pub names: Vec<String>,
    pub chem: Csr,
    pub gap: Csr,
    pub sign: Vec<i8>,
    pub nmj: Vec<NmjEdge>,
}

struct Reader<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let end = self.p.checked_add(n).filter(|&e| e <= self.b.len());
        let end = end.ok_or_else(|| format!("truncated connectome data at byte {}", self.p))?;
        let s = &self.b[self.p..end];
        self.p = end;
        Ok(s)
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, String> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into().unwrap()))
    }
    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn f32(&mut self) -> Result<f32, String> {
        Ok(f32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn csr(&mut self, n: usize) -> Result<Csr, String> {
        let nnz = self.u32()? as usize;
        let row_ptr = (0..=n).map(|_| self.u32()).collect::<Result<Vec<_>, _>>()?;
        let col = (0..nnz).map(|_| self.u32()).collect::<Result<Vec<_>, _>>()?;
        let w = (0..nnz).map(|_| self.f32()).collect::<Result<Vec<_>, _>>()?;
        if row_ptr.last().copied() != Some(nnz as u32) || col.iter().any(|&c| c as usize >= n) {
            return Err("corrupt CSR block".into());
        }
        Ok(Csr { row_ptr, col, w })
    }
}

impl Connectome {
    pub fn embedded() -> Connectome {
        Connectome::from_bytes(include_bytes!("../data/connectome.bin")).expect("embedded connectome is valid")
    }

    pub fn from_bytes(b: &[u8]) -> Result<Connectome, String> {
        let mut r = Reader { b, p: 0 };
        if r.take(4)? != b"CEL1" {
            return Err("bad magic".into());
        }
        let n = r.u32()? as usize;
        if n != N_NEURONS {
            return Err(format!("expected {N_NEURONS} neurons, found {n}"));
        }
        let mut names = Vec::with_capacity(n);
        for _ in 0..n {
            let len = r.u8()? as usize;
            names.push(String::from_utf8(r.take(len)?.to_vec()).map_err(|e| e.to_string())?);
        }
        let chem = r.csr(n)?;
        let gap = r.csr(n)?;
        let sign = r.take(n)?.iter().map(|&s| s as i8).collect();
        let m = r.u32()? as usize;
        let mut nmj = Vec::with_capacity(m);
        for _ in 0..m {
            nmj.push(NmjEdge { neuron: r.u16()?, muscle: r.u16()?, w: r.f32()? });
        }
        Ok(Connectome { names, chem, gap, sign, nmj })
    }

    pub fn index_of(&self, name: &str) -> Option<usize> {
        self.names.iter().position(|n| n == name)
    }
}
