const $c=s=>document.querySelector(s);
const cloudState={documents:[],busy:false};
function cloudMessage(msg){const el=$c("#cloudStatus");if(el)el.textContent=msg}
async function cloudRequest(path,options={}){
  const token=await window.EthanAuth?.getToken();
  if(!token)throw new Error("Please sign in to access your cloud documents.");
  const res=await fetch(path,{...options,headers:{"Content-Type":"application/json","Authorization":"Bearer "+token,...(options.headers||{})}});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data.error||"Cloud request failed");
  return data;
}
function fmtCloudSize(n){let v=Number(n)||0;const units=["B","KB","MB","GB"];let i=0;while(v>=1024&&i<3){v/=1024;i++}return v.toFixed(i?1:0)+" "+units[i]}
function escapeCloud(s){return String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function renderCloud(){
 const list=$c("#cloudFileList");if(!list)return;
 if(!cloudState.documents.length){list.innerHTML='<div class="empty">Your secure cloud library is ready. Upload your first document.</div>';return}
 list.innerHTML=cloudState.documents.map(d=>`<div class="file-row" data-cloud-id="${d.id}">
  <div class="file-type">CLOUD</div><div><b>${escapeCloud(d.name)}</b><small>${fmtCloudSize(d.size_bytes)} • ${new Date(d.created_at).toLocaleString()}</small></div>
  <div class="file-actions"><button data-cloud-action="download">Download</button><button data-cloud-action="rename">Rename</button><button data-cloud-action="star">${d.is_starred?"★":"☆"}</button><button data-cloud-action="delete">Delete</button></div>
 </div>`).join("");
 list.querySelectorAll(".file-row").forEach(row=>row.addEventListener("click",e=>{
  const action=e.target?.dataset?.cloudAction;if(!action)return;
  const doc=cloudState.documents.find(x=>x.id===row.dataset.cloudId);if(doc)cloudAction(doc,action);
 }));
}
async function loadCloud(){
 try{cloudMessage("Loading your secure library…");const data=await cloudRequest("/api/documents");cloudState.documents=data.documents||[];renderCloud();cloudMessage(cloudState.documents.length+" document(s) in your secure library.");}
 catch(e){cloudMessage(e.message);renderCloud()}
}
async function cloudAction(doc,action){
 try{
  if(action==="download"){const d=await cloudRequest("/api/documents?action=download&id="+encodeURIComponent(doc.id));window.open(d.url,"_blank","noopener,noreferrer");return}
  if(action==="rename"){const name=prompt("New document name",doc.name);if(!name)return;await cloudRequest("/api/documents",{method:"PATCH",body:JSON.stringify({id:doc.id,action:"rename",value:name})});}
  if(action==="star")await cloudRequest("/api/documents",{method:"PATCH",body:JSON.stringify({id:doc.id,action:"star",value:!doc.is_starred})});
  if(action==="delete"&&confirm("Permanently delete this cloud document?"))await cloudRequest("/api/documents?id="+encodeURIComponent(doc.id),{method:"DELETE"});
  await loadCloud();
 }catch(e){cloudMessage(e.message)}
}
async function uploadCloud(files){
 const input=$c("#cloudUpload");let done=0;
 for(const file of [...files]){
  try{
   cloudMessage("Preparing secure upload: "+file.name);
   const signed=await cloudRequest("/api/documents",{method:"POST",body:JSON.stringify({action:"presign",name:file.name,mimeType:file.type||"application/octet-stream",size:file.size})});
   const put=await fetch(signed.url,{method:"PUT",headers:signed.headers,body:file});
   if(!put.ok)throw new Error("Secure storage upload failed ("+put.status+")");
   await cloudRequest("/api/documents",{method:"POST",body:JSON.stringify({action:"confirm",id:signed.id})});
   done++;
  }catch(e){cloudMessage(file.name+": "+e.message)}
 }
 if(done){cloudMessage(done+" document(s) uploaded securely.");await loadCloud()}
 if(input)input.value="";
}
window.addEventListener("ethan-auth-ready",async()=>{
 const account=$c("#accountBtn"),modal=$c("#authModal"),close=$c("#authClose"),form=$c("#authForm"),mode=$c("#authMode"),title=$c("#authTitle"),switcher=$c("#authSwitch"),nameField=$c("#authNameWrap");
 function showAuth(){modal.hidden=false;$c("#authEmail")?.focus()}
 function hideAuth(){modal.hidden=true}
 account?.addEventListener("click",async()=>{
  try{const s=await window.EthanAuth.session();if(s?.data?.user){if(confirm("Sign out of Ethan Document?")){await window.EthanAuth.signOut();account.textContent="Sign in";cloudMessage("Signed out.");}}else showAuth()}catch{showAuth()}
 });
 close?.addEventListener("click",hideAuth);
 switcher?.addEventListener("click",()=>{const signup=mode.value==="signin";mode.value=signup?"signup":"signin";title.textContent=signup?"Create your account":"Welcome back";switcher.textContent=signup?"Already have an account? Sign in":"New here? Create an account";nameField.hidden=!signup});
 form?.addEventListener("submit",async e=>{
  e.preventDefault();const submit=form.querySelector('button[type="submit"]');submit.disabled=true;
  try{
   const email=$c("#authEmail").value.trim(),password=$c("#authPassword").value;
   const result=mode.value==="signup"?await window.EthanAuth.signUp($c("#authName").value.trim(),email,password):await window.EthanAuth.signIn(email,password);
   if(result?.error)throw new Error(result.error.message||"Authentication failed");
   hideAuth();account.textContent="My Account";cloudMessage("Signed in successfully.");await loadCloud();
  }catch(err){$c("#authError").textContent=err.message}
  finally{submit.disabled=false}
 });
 $c("#cloudUploadBtn")?.addEventListener("click",async()=>{const s=await window.EthanAuth.session();if(!s?.data?.user){showAuth();return}$c("#cloudUpload")?.click()});
 $c("#cloudUpload")?.addEventListener("change",e=>{if(e.target.files?.length)uploadCloud(e.target.files)});
 $c("#cloudRefresh")?.addEventListener("click",loadCloud);
 try{const s=await window.EthanAuth.session();if(s?.data?.user){account.textContent="My Account";loadCloud()}else account.textContent="Sign in"}catch{account.textContent="Sign in"}
});
