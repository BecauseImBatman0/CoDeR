"""Decode captured buffers on CPU; recover exact surface addresses on GPU."""
import concurrent.futures as futures
import ctypes
import gzip
import os
import time
import numpy as np
import torch


def prepare(cap,first,local,selected):
    begin=time.perf_counter();h,w=cap.height,cap.width
    ids=np.empty((124,h,w),np.int32);packed=np.empty((124,h,w,4),np.uint8)
    triangles=np.empty((124,cap.n+1,3,3),np.float64);intr=np.empty((124,6),np.float64)
    def decode(i):
        index=first+i
        a=np.frombuffer(gzip.decompress((cap.root/'frames'/f'{index:04d}.gbuffer.bin.gz').read_bytes()),np.uint8).reshape(5,h,w,4)[:,::-1]
        ids[i]=(a[0,:,:,0].astype(np.int32)<<16)|(a[0,:,:,1].astype(np.int32)<<8)|a[0,:,:,2]
        packed[i]=a[4]
    # The many small per-part transforms contend on the GIL in the decode pool.
    # Keep them on the caller while zlib releases the GIL in background threads.
    with futures.ThreadPoolExecutor(max_workers=int(os.environ.get('CODEWORLD_GEOMETRY_THREADS','24'))) as ex:
        pending=[ex.submit(decode,i) for i in range(124)]
        for i in range(124):
            tr,_=cap.triangles(first+i);view,k=cap.camera(first+i)
            triangles[i]=tr.astype(np.float64)@view[:3,:3].T+view[:3,3]
            intr[i]=[k[n] for n in ['fx','fy','cx','cy','near','far']]
        triangles_done=time.perf_counter()
        for future in pending:future.result()
    decoded=time.perf_counter()
    a_ids=torch.from_numpy(ids).cuda();a_packed=torch.from_numpy(packed).cuda()
    a_tri=torch.from_numpy(triangles).cuda();a_intr=torch.from_numpy(intr).cuda()
    arrays={'ids':a_ids,'bary':torch.empty((124,h,w,3),dtype=torch.float32,device='cuda'),
            'valid':torch.empty((124,h,w),dtype=torch.uint8,device='cuda'),
            'depth':torch.empty((124,h,w),dtype=torch.float32,device='cuda')}
    lib=ctypes.CDLL(str(local/'gpu_project_v2.so'));fn=lib.launch_geometry
    fn.argtypes=[ctypes.c_void_p]*7+[ctypes.c_int]*4+[ctypes.c_void_p];fn.restype=ctypes.c_int
    torch.cuda.synchronize();uploaded=time.perf_counter()
    args=[a_ids,a_packed,a_tri,a_intr,arrays['bary'],arrays['valid'],arrays['depth']]
    code=fn(*[a.data_ptr() for a in args],124,w,h,cap.n+1,torch.cuda.current_stream().cuda_stream)
    assert code==0;torch.cuda.synchronize();computed=time.perf_counter()
    sources={}
    for i in selected:
        sources[first+i]={key:array[i].cpu().numpy() for key,array in arrays.items()}
        sources[first+i]['valid']=sources[first+i]['valid'].astype(bool)
        sources[first+i]['entity']=cap.owner[sources[first+i]['ids']]
    info={'decode_and_triangle_seconds':decoded-begin,'triangle_seconds_overlapped':triangles_done-begin,
          'upload_seconds':uploaded-decoded,
          'gpu_geometry_seconds':computed-uploaded,'source_download_seconds':time.perf_counter()-computed,
          'total_seconds':time.perf_counter()-begin}
    return arrays,sources,info
