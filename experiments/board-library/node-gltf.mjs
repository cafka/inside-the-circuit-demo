// Decode embedded GLB artwork with the existing Sharp dependency. Geometry,
// transforms and PBR definitions still use the same Three.js GLTFLoader.
import sharp from 'sharp';
import {GLTFLoader,THREE} from '../multimodal-cad/dependencies.mjs';

export async function loadNodeGLB(bytes){
 const loader=new GLTFLoader();
 loader.register(parser=>({name:'ITC_NODE_IMAGE_SOURCE',beforeRoot(){
  const images=new Map();
  parser.loadImageSource=async index=>{
   if(!images.has(index))images.set(index,(async()=>{
    const source=parser.json.images[index];let encoded;
    if(source.bufferView!==undefined)encoded=Buffer.from(await parser.getDependency('bufferView',source.bufferView));
    else if(/^data:image\/[a-z0-9.+-]+;base64,/i.test(source.uri||''))encoded=Buffer.from(source.uri.slice(source.uri.indexOf(',')+1),'base64');
    else throw Error('server_GLTF_external_image_not_allowed');
    const {data,info}=await sharp(encoded).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    if(info.channels!==4)throw Error('server_GLTF_image_channels_unsupported');
    const texture=new THREE.DataTexture(new Uint8Array(data),info.width,info.height,THREE.RGBAFormat,THREE.UnsignedByteType);
    texture.flipY=false;texture.needsUpdate=true;return texture;
   })());
   return (await images.get(index)).clone();
  };
 }}));
 return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
}
