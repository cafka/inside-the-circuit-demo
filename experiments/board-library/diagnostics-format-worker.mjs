self.onmessage=({data})=>{try{self.postMessage({id:data.id,text:JSON.stringify(data.value,null,2)});}catch(error){self.postMessage({id:data.id,error:error.message});}};
