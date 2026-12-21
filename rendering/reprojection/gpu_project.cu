#include <cuda_runtime.h>
#include <stdint.h>
#include <math.h>

__device__ float dot3(float a,float b,float c,float x,float y,float z) {
  return (a*x+b*y)+c*z;
}
__device__ double sum16(const double* x) {
  double r0=x[0]+x[8],r1=x[1]+x[9],r2=x[2]+x[10],r3=x[3]+x[11];
  double r4=x[4]+x[12],r5=x[5]+x[13],r6=x[6]+x[14],r7=x[7]+x[15];
  return ((r0+r1)+(r2+r3))+((r4+r5)+(r6+r7));
}

__global__ void project(
 const int* target_ids,const float* bary,const uint8_t* target_valid,const uint8_t* white,
 const int* owner,const int* source_ids,const uint8_t* source_valid,const float* source_depth,
 const float* triangles,const float* normals,const uint8_t* visible,const float* distance,
 const uint8_t* source_rgb,const double* intr,const int* order,const int* source_frames,
 uint8_t* rgb,uint8_t* coverage,int* provenance,float* contributions,uint8_t* tap_masks,
 int frames,int width,int height,int ntri,int write_provenance) {
 long p=(long)blockIdx.x*blockDim.x+threadIdx.x;
 long pixels=(long)width*height,total=pixels*frames;
 if(p>=total)return;
 int id=target_ids[p];
 rgb[p*3]=white[p*3];rgb[p*3+1]=white[p*3+1];rgb[p*3+2]=white[p*3+2];coverage[p]=0;
 if(write_provenance) for(int s=0;s<16;s++) {
   provenance[p*16+s]=-1;contributions[p*16+s]=0;tap_masks[p*16+s]=0;
 }
 if(id<=0 || !target_valid[p])return;
 float b0=bary[p*3],b1=bary[p*3+1],b2=bary[p*3+2];
 double weights[16],colors[48];uint8_t masks[16];
 for(int i=0;i<16;i++){weights[i]=0;masks[i]=0;colors[i*3]=colors[i*3+1]=colors[i*3+2]=0;}
 float residual=1;int first=-1,part=owner[id];
 for(int rank=0;rank<16;rank++) {
   int s=order[part*16+rank];long base=(long)s*pixels;
   const float* tr=triangles+((long)s*ntri+id)*9;
   float cx=dot3(tr[0],tr[3],tr[6],b0,b1,b2);
   float cy=dot3(tr[1],tr[4],tr[7],b0,b1,b2);
   float cz=dot3(tr[2],tr[5],tr[8],b0,b1,b2),z=-cz;
   const double* k=intr+s*8;
   float fx=(float)k[0],fy=(float)k[1],ox=(float)k[2],oy=(float)k[3];
   float safe=fmaxf(z,1e-12f);
   float x=(fx*cx/safe+ox)-.5f,y=(-fy*cy/safe+oy)-.5f;
   int xx=(int)floorf(fminf(fmaxf(x,-1e6f),1e6f));
   int yy=(int)floorf(fminf(fmaxf(y,-1e6f),1e6f));
   double dx=(double)x-xx,dy=(double)y-yy;
   int nearest=(dx>=.5)+2*(dy>=.5);
   const float* no=normals+((long)s*ntri+id)*3;
   float nx=no[0],ny=no[1],nz=no[2];
   float cosine=fabsf(dot3(nx,ny,nz,-cx,-cy,-cz))/fmaxf(sqrtf((cx*cx+cy*cy)+cz*cz),1e-12f);
   if(!(z>(float)k[4] && z<(float)k[5] && cosine>.075f && visible[(long)s*ntri+id]))continue;
   double bw[4]={(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy};
   float numerator=dot3(nx,ny,nz,cx,cy,cz);
   float delta=fabsf(nx)/fx+fabsf(ny)/fy;
   bool good[4];long addresses[4];uint8_t taps=0;
   for(int tap=0;tap<4;tap++) {
     int tx=xx+(tap&1),ty=yy+(tap>>1);
     int sx=min(max(tx,0),width-1),sy=min(max(ty,0),height-1);
     long q=base+(long)sy*width+sx;addresses[tap]=q;
     double rx=((double)tx+.5-k[2])/k[0],ry=-((double)ty+.5-k[3])/k[1];
     double denominator=((double)nx*rx+(double)ny*ry)-(double)nz;
     double predicted=fabs(denominator)>1e-12?(double)numerator/denominator:NAN;
     double za=(double)numerator/((denominator+(double)delta)+1e-30);
     double zb=(double)numerator/((denominator-(double)delta)+1e-30);
     double observed=source_depth[q];
     good[tap]=tx>=0 && tx<width && ty>=0 && ty<height && source_valid[q] && source_ids[q]==id
        && observed>=fmin(za,zb)-.002 && observed<=fmax(za,zb)+.002
        && predicted>k[4] && predicted<k[5];
     if(good[tap])taps|=(1<<tap);else bw[tap]=0;
   }
   if(!good[nearest])continue;
   double totalw=((bw[0]+bw[1])+bw[2])+bw[3];
   if(totalw<=1e-10)continue;
   for(int tap=0;tap<4;tap++)bw[tap]/=fmax(totalw,1e-15);
   double col[3]={0,0,0},dist=0;
   for(int tap=0;tap<4;tap++) {
     long q=addresses[tap];dist+=bw[tap]*(double)distance[q];
     for(int c=0;c<3;c++)col[c]+=bw[tap]*(double)source_rgb[q*3+c];
   }
   double a=fmin(fmax(dist/12.,0.),1.);double opacity=(a*a)*(3.-2.*a);
   if(first<0)first=s;
   weights[s]+=(double)residual*opacity;
   residual=(float)((double)residual*(1.-opacity));
   for(int c=0;c<3;c++)colors[s*3+c]=col[c];
   masks[s]=taps;
 }
 if(first<0)return;
 weights[first]+=(double)residual;
 double totalw=sum16(weights),col[3]={0,0,0};
 for(int s=0;s<16;s++) {
   weights[s]/=fmax(totalw,1e-15);
   for(int c=0;c<3;c++)col[c]+=weights[s]*colors[s*3+c];
   if(write_provenance) {
     contributions[p*16+s]=(float)weights[s];
     if(weights[s]>0){provenance[p*16+s]=source_frames[s];tap_masks[p*16+s]=masks[s];}
   }
 }
 coverage[p]=255;
 for(int c=0;c<3;c++)rgb[p*3+c]=(uint8_t)fmin(fmax(nearbyint(col[c]),0.),255.);
}

extern "C" int launch_project(
 const int* target_ids,const float* bary,const uint8_t* target_valid,const uint8_t* white,
 const int* owner,const int* source_ids,const uint8_t* source_valid,const float* source_depth,
 const float* triangles,const float* normals,const uint8_t* visible,const float* distance,
 const uint8_t* source_rgb,const double* intr,const int* order,const int* source_frames,
 uint8_t* rgb,uint8_t* coverage,int* provenance,float* contributions,uint8_t* tap_masks,
 int frames,int width,int height,int ntri,int write_provenance,void* stream) {
 long n=(long)frames*width*height;
 project<<<(n+127)/128,128,0,(cudaStream_t)stream>>>(target_ids,bary,target_valid,white,owner,
 source_ids,source_valid,source_depth,triangles,normals,visible,distance,source_rgb,intr,order,source_frames,
 rgb,coverage,provenance,contributions,tap_masks,frames,width,height,ntri,write_provenance);
 return (int)cudaGetLastError();
}

__device__ double dotd(double a,double b,double c,double x,double y,double z) {
  // NumPy's contiguous float64 three-term einsum uses the 0,2,1 reduction order.
  return (a*x+c*z)+b*y;
}
__global__ void geometry(const int* ids,const uint8_t* packed_depth,const double* triangles,
 const double* intr,float* bary,uint8_t* valid,float* depth,int frames,int width,int height,int ntri) {
 long p=(long)blockIdx.x*blockDim.x+threadIdx.x,pixels=(long)width*height;
 if(p>=pixels*frames)return;
 int frame=p/pixels,id=ids[p];const double* k=intr+frame*6;
 bary[p*3]=bary[p*3+1]=bary[p*3+2]=0;valid[p]=0;depth[p]=0;
 if(id<=0)return;
 const uint8_t* packed=packed_depth+p*4;
 double d=((double)packed[0]/256.+(double)packed[1]/65536.)+(double)packed[2]/16777216.;
 d+=(double)packed[3]/(16777216.*255.);float z=(float)(d*k[5]);depth[p]=z;
 const double* tr=triangles+((long)frame*ntri+id)*9;
 double a=tr[3]-tr[0],b=tr[4]-tr[1],c=tr[5]-tr[2];
 double e=tr[6]-tr[0],f=tr[7]-tr[1],g=tr[8]-tr[2];
 double nx=b*g-c*f,ny=c*e-a*g,nz=a*f-b*e;
 long xy=p%pixels;int yy=xy/width,xx=xy%width;
 double rx=((double)xx+.5-k[2])/k[0],ry=-((double)yy+.5-k[3])/k[1];
 double denominator=dotd(nx,ny,nz,rx,ry,-1.);
 double numerator=dotd(nx,ny,nz,tr[0],tr[1],tr[2]);
 double zz=fabs(denominator)>1e-20?numerator/denominator:0.;
 double dx=rx*zz-tr[0],dy=ry*zz-tr[1],dz=-zz-tr[2];
 double d00=dotd(a,b,c,a,b,c),d01=dotd(a,b,c,e,f,g),d11=dotd(e,f,g,e,f,g);
 double d20=dotd(dx,dy,dz,a,b,c),d21=dotd(dx,dy,dz,e,f,g),den=d00*d11-d01*d01;
 double b1=fabs(den)>1e-25?(d11*d20-d01*d21)/den:0.;
 double b2=fabs(den)>1e-25?(d00*d21-d01*d20)/den:0.,b0=(1.-b1)-b2;
 bary[p*3]=(float)b0;bary[p*3+1]=(float)b1;bary[p*3+2]=(float)b2;
 double delta=fabs(nx)/k[0]+fabs(ny)/k[1];
 double za=numerator/((denominator+delta)+1e-30),zb=numerator/((denominator-delta)+1e-30);
 valid[p]=fmin(fmin(b0,b1),b2)>=-1e-7 && fmax(fmax(b0,b1),b2)<=1.+1e-7
   && zz>k[4] && zz<k[5] && (double)z>=fmin(za,zb)-.002
   && (double)z<=fmax(za,zb)+.002 && fabs(den)>1e-25;
}

extern "C" int launch_geometry(const int* ids,const uint8_t* packed_depth,const double* triangles,
 const double* intr,float* bary,uint8_t* valid,float* depth,int frames,int width,int height,int ntri,void* stream) {
 long n=(long)frames*width*height;
 geometry<<<(n+255)/256,256,0,(cudaStream_t)stream>>>(ids,packed_depth,triangles,intr,bary,valid,depth,frames,width,height,ntri);
 return (int)cudaGetLastError();
}
