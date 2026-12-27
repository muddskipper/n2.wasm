import json,numpy as np
m=json.load(open('core/data/meta.json')); N=302; rng=np.random.default_rng(3)
A=np.zeros((N,N))
for a,b,w in m['edges']+m['gap']:
    if a!=b: A[a,b]+=np.log1p(10*w); A[b,a]+=np.log1p(10*w)
deg=np.array([sum(1 for e in m['edges']+m['gap'] if i in e[:2]) for i in range(N)])
p=rng.normal(size=(N,3))*.5; W=A/np.maximum(1,np.sqrt(np.outer(A.sum(1)+1,A.sum(1)+1)))*6
for it in range(900):
    d=p[:,None]-p[None]; r2=(d**2).sum(-1)+1e-3; k=0.0022
    f=(d/r2[...,None]*k).sum(1)-(d*W[...,None]).sum(1)*0.011-p*0.010
    f[np.arange(N)]+=0; step=np.clip(f,-.05,.05)*(1.6*(1-it/950)+.1); p+=step
p-=np.median(p,0); r=np.linalg.norm(p,axis=1); R=np.percentile(r,92); p=p/R; r=np.linalg.norm(p,axis=1); p*= (np.minimum(1.18,r)/np.maximum(r,1e-6))[:,None]
print('spread',np.linalg.norm(p,axis=1).mean(), 'nn',np.sort(np.linalg.norm(p[:,None]-p[None],axis=-1)+np.eye(N)*9,axis=1)[:,0].mean())
out={'names':m['names'],'cls':m['class'],'job':m['type'],'calm':[i for i in range(N) if m['sign'][i]<0],
 'syn':[x for a,b,w in m['edges'] if a!=b for x in (a,b,round(w*10))],'gap':[x for a,b,w in m['gap'] if a!=b for x in (a,b,max(1,round(w*10)))],
 'body':[[round(v,3) for v in q] for q in m['pos3']],'web':[[round(float(v),3) for v in q] for q in p]}
s='// Connections: Cook et al. 2019 via OpenWorm ConnectomeToolbox (MIT). Positions: OpenWorm c302 (MIT). "web" is a computed layout: strongly connected cells sit close together.\nexport default '+json.dumps(out,separators=(',',':'))+';\n'
open('web/connections.js','w').write(s); print(len(s),len(out['syn'])//3,len(out['gap'])//3,np.argsort(-deg)[:8],[m['names'][i] for i in np.argsort(-deg)[:14]])
