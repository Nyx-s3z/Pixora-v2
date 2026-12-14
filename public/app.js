const toast = document.getElementById("toast");
let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

const viewCopy = {
  home:["Your feed","Your Emnity connections and Pixora moments, in one place."],
  following:["Following","The latest posts and Sparks from people you follow."],
  explore:["Explore","Discover recent posts and Sparks from the Pixora community."],
  sparks:["Sparks","Short videos, made to catch your attention."],
  messages:["Messages","Private conversations on Pixora."],
  notifications:["Notifications","Updates from your Pixora conversations and community."],
  profile:["Your profile","Your Pixora profile will use your linked Emnity identity."],
  userProfile:["Profile","View this Pixora profile and their posts."],
  saved:["Saved","Your bookmarked Pixora moments."]
};
let activeView="home";
let selectedPublicUsername=null;
let feedRequestSequence=0;
let homeSparksRequestSequence=0;
let sparksPlaybackObserver=null,sparksVisibilityHandler=null,sparksActiveVideo=null;
function sparksStorageKey(){return "pixora:sparks:last-post:" + String(signedInUser?.id||signedInUser?.username||"guest");}
function sparksSoundKey(){return "pixora:sparks:sound:" + String(signedInUser?.id||signedInUser?.username||"guest");}
function sparksSoundEnabled(){try{return localStorage.getItem(sparksSoundKey())!=="off";}catch{return true;}}
function setSparksSoundEnabled(enabled){try{localStorage.setItem(sparksSoundKey(),enabled?"on":"off");}catch{}}
function stopSparksPlayback(){
 if(sparksPlaybackObserver){sparksPlaybackObserver.disconnect();sparksPlaybackObserver=null;}
 if(sparksVisibilityHandler){document.removeEventListener("visibilitychange",sparksVisibilityHandler);sparksVisibilityHandler=null;}
 document.querySelectorAll("#feedColumn .spark-card video").forEach(video=>video.pause());
 sparksActiveVideo=null;
}
function startSparksPlayback(cards,column){
 stopSparksPlayback();
 if(!cards.length)return;
 const ratios=new Map(cards.map(card=>[card,0]));
 const updateActive=()=>{
  if(document.hidden){cards.forEach(card=>card.querySelector("video")?.pause());sparksActiveVideo=null;return;}
  let bestCard=null,bestRatio=0;
  ratios.forEach((ratio,card)=>{if(ratio>bestRatio){bestRatio=ratio;bestCard=card;}});
  const nextVideo=bestRatio>=.55&&bestCard?bestCard.querySelector("video"):null;
  if(sparksActiveVideo&&sparksActiveVideo!==nextVideo)sparksActiveVideo.pause();
  sparksActiveVideo=nextVideo;
  cards.forEach(card=>{const video=card.querySelector("video");if(!video)return;if(video!==sparksActiveVideo)video.pause();});
  if(sparksActiveVideo){
   sparksActiveVideo.muted=!sparksSoundEnabled();
   sparksActiveVideo.defaultMuted=!sparksSoundEnabled();
   const activeVideo=sparksActiveVideo;
   const attempt=activeVideo.play();
   if(attempt&&typeof attempt.catch==="function")attempt.catch(()=>{
    if(sparksSoundEnabled()&&activeVideo){activeVideo.muted=true;activeVideo.play().catch(()=>{});}
   });
   try{localStorage.setItem(sparksStorageKey(),bestCard.dataset.postId||"");}catch{}
  }
 };
 if("IntersectionObserver" in window){
  sparksPlaybackObserver=new IntersectionObserver(entries=>{entries.forEach(entry=>ratios.set(entry.target,entry.isIntersecting?entry.intersectionRatio:0));updateActive();},{root:column,threshold:[0,.1,.25,.4,.5,.55,.65,.75,.9,1]});
  cards.forEach(card=>sparksPlaybackObserver.observe(card));
 }else{
  const first=cards[0],video=first.querySelector("video");if(video){video.muted=!sparksSoundEnabled();video.defaultMuted=!sparksSoundEnabled();sparksActiveVideo=video;video.play().catch(()=>{});try{localStorage.setItem(sparksStorageKey(),first.dataset.postId||"");}catch{}}
 }
 sparksVisibilityHandler=()=>{if(document.hidden){cards.forEach(card=>card.querySelector("video")?.pause());sparksActiveVideo=null;}else updateActive();};
 document.addEventListener("visibilitychange",sparksVisibilityHandler);
}
const TT_FEED_VIEWS=["home","following","sparks"];
function isTouchLayout(){return document.documentElement.classList.contains("tt");}
async function openInbox(){
  let target="messages";
  try{
    const response=await fetch("/api/notifications/unread-count",{credentials:"same-origin",cache:"no-store"});
    if(response.ok){const data=await response.json();inboxState={count:data.count||0,other:data.other||0};if(inboxState.other>0&&inboxState.count-inboxState.other===0)target="notifications";}
  }catch{}
  setView(target);
}
function setView(view,openConversationId=null) {
  if(view==="inbox")return openInbox();
  const tt=isTouchLayout(),ttFeed=tt&&TT_FEED_VIEWS.includes(view),reels=window.PixoraReels;
  stopMessagePolling();
  document.body.classList.remove("tt-thread-open");
  reels?.closeViewer?.();
  if(!ttFeed)reels?.destroyFeed?.();
  if(view!=="home")document.querySelectorAll("#homeSparksFeed video").forEach(video=>video.pause());
  if(activeView==="sparks"&&view!=="sparks")stopSparksPlayback();
  activeView=view;
  document.body.classList.toggle("sparks-view",!tt&&view==="sparks");
  document.body.classList.toggle("tt-feedview",ttFeed);
  document.body.dataset.view=view;
  const copy=viewCopy[view]||viewCopy.home;
  document.getElementById("pageTitle").textContent=copy[0]+".";
  document.getElementById("pageSubtitle").textContent=copy[1];
  document.querySelectorAll("[data-view]").forEach(button=>{const target=button.dataset.view;button.classList.toggle("active",target===view||(target==="inbox"&&(view==="messages"||view==="notifications")));});
  document.getElementById("storiesSection").classList.toggle("hidden",!(tt?view==="explore":view==="home"));
  document.getElementById("homeSparksSection").classList.toggle("hidden",tt||view!=="home");
  document.getElementById("accountMenu").classList.add("hidden");
  document.getElementById("accountMenuToggle").setAttribute("aria-expanded","false");
  document.getElementById("feedSwitch").classList.toggle("hidden",tt||!["home","following"].includes(view));
  reels?.setFeedbar?.(ttFeed?view:null);
  const column=document.getElementById("feedColumn");
  column.onclick=null;
  if(!ttFeed)column.classList.remove("tt-reel-col","sparks-mode");
  window.scrollTo(0,0);
  if(ttFeed){reels?.loadFeed?.(view);if(view==="home")loadStories();return;}
  if(view==="home"){loadPosts("all");loadStories();loadHomeSparks();}
  else if(view==="sparks"||view==="saved"||view==="following") loadPosts(view==="sparks"?"spark":view==="saved"?"saved":"following");
  else if(view==="profile") loadProfile();
  else if(view==="userProfile") loadPublicProfile(selectedPublicUsername);
  else if(view==="explore"){loadExplore();if(tt)loadStories();}
  else if(view==="messages") loadConversations(openConversationId);
  else if(view==="notifications") loadNotifications();
}
document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",()=>setView(button.dataset.view)));
document.querySelectorAll("[data-feed]").forEach(button=>button.addEventListener("click",()=>{const mode=button.dataset.feed;document.querySelectorAll("[data-feed]").forEach(item=>item.classList.toggle("selected",item===button));setView(mode==="following"?"following":"home");}));
document.getElementById("mobileProfileButton")?.addEventListener("click",()=>setView("profile"));
document.getElementById("accountSwitcher").addEventListener("click",()=>setView("profile"));
const accountMenu=document.getElementById("accountMenu"),accountMenuToggle=document.getElementById("accountMenuToggle");
accountMenuToggle.addEventListener("click",event=>{event.stopPropagation();accountMenu.classList.toggle("hidden");accountMenuToggle.setAttribute("aria-expanded",String(!accountMenu.classList.contains("hidden")));});
document.getElementById("accountMenuProfile").addEventListener("click",()=>setView("profile"));
document.getElementById("accountMenuSettings").addEventListener("click",()=>{accountMenu.classList.add("hidden");openSettings();});
document.addEventListener("click",event=>{if(!event.target.closest(".sidebar-bottom")){accountMenu.classList.add("hidden");accountMenuToggle.setAttribute("aria-expanded","false");}});

function initials(name,username) {
  const source=String(name||username||"?").trim(),words=source.split(/\s+/).filter(Boolean);
  return (words.length>1?words[0][0]+words[1][0]:source.slice(0,2)).toUpperCase();
}
function setAvatarElement(element,url,name,username){if(url&&/^https:\/\//i.test(url)){const img=document.createElement("img");img.src=url;img.alt="";img.loading="lazy";element.textContent="";element.append(img);element.classList.add("has-avatar-image");}else{element.textContent=initials(name,username);}}
function setAvatar(id,value){
 const element=document.getElementById(id);if(!element)return;
 if(value&&/^https:\/\//i.test(value)||value&&/^data:image\//i.test(value)){
  element.textContent="";element.style.backgroundImage="url("+JSON.stringify(value).slice(1,-1)+")";element.style.backgroundSize="cover";element.style.backgroundPosition="center";element.classList.add("has-avatar-image");
 }else{element.style.backgroundImage="";element.classList.remove("has-avatar-image");element.textContent=value||"?";}
}
let pixoraAvatarUrl=null,emnityAvatarUrl=null;
let signedInUser=null;
function setAccountText(id,value){const node=document.getElementById(id);if(node)node.textContent=value;}
async function loadMobileProfileAvatar(){try{const response=await fetch("/api/account",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});if(!response.ok)return;const data=await response.json(),user=data.user||{},node=document.getElementById("mobileProfileAvatar");if(node)setAvatarElement(node,user.avatarUrl||user.emnityAvatarUrl||null,user.displayName,user.username);}catch(error){console.warn("Mobile profile avatar unavailable:",error);}}
async function loadAccount(){
  try{
    const response=await fetch("/api/me",{method:"GET",credentials:"same-origin",headers:{Accept:"application/json"},cache:"no-store"});
    if(!response.ok)throw new Error("Account details could not be loaded.");
    const data=await response.json();
    if(!data.user||!data.user.username)throw new Error("No signed-in Emnity account was returned.");
    const user=data.user;signedInUser=user;
    const username=String(user.username),displayName=String(user.displayName||username),mark=initials(displayName,username);emnityAvatarUrl=user.avatarData||null;
    try{const accountResponse=await fetch("/api/account",{credentials:"same-origin",cache:"no-store"});if(accountResponse.ok){const accountData=await accountResponse.json();pixoraAvatarUrl=accountData.user?.avatarSource==="custom"?accountData.user.avatarUrl:null;const mobileAvatar=document.getElementById("mobileProfileAvatar");if(mobileAvatar)setAvatarElement(mobileAvatar,accountData.user?.avatarUrl||accountData.user?.emnityAvatarUrl||null,accountData.user?.displayName,accountData.user?.username);}}catch{} 
    setAccountText("accountUsername","@"+username);
    setAccountText("accountDisplayName",displayName);
    setAccountText("profileDisplayName",displayName);
    setAccountText("profileUsername","@"+username);
    setAccountText("settingsDisplayName",displayName);
    setAccountText("settingsUsername","@"+username);
    setAccountText("settingsSiteRole",user.siteRole||"Member");
    ["accountAvatar","accountOptionAvatar","profileAvatar","settingsAvatar"].forEach(id=>setAvatar(id,pixoraAvatarUrl||emnityAvatarUrl||mark));
    document.documentElement.dataset.account="connected";
  }catch(error){
    signedInUser=null;document.documentElement.dataset.account="disconnected";
    setAccountText("accountUsername","@unavailable");
    setAccountText("accountDisplayName","Could not load profile");
    setAccountText("profileDisplayName","Account unavailable");
    setAccountText("profileUsername","Emnity profile unavailable");
    ["accountAvatar","accountOptionAvatar","profileAvatar"].forEach(id=>setAvatar(id,"?"));
    console.error("Pixora account loading failed:",error);showToast("Couldn't load your Emnity account. Try refreshing.");
  }
}
async function loadProfile(){
  const column=document.getElementById("feedColumn");
  column.innerHTML=`<section class="account-page">
    <div class="account-profile-card"><div class="account-profile-top"><span class="avatar account-profile-avatar" id="accountPageAvatar">?</span><div class="account-profile-identity"><h2 id="accountPageName">Loading account…</h2><p id="accountPageUsername">@loading</p></div><button class="profile-settings-button" id="profileSettingsButton">⚙ Settings</button></div>
    <div class="account-stats"><button class="account-stat" data-account-list="followers"><strong id="accountFollowerCount">—</strong><span>Followers</span></button><button class="account-stat" data-account-list="following"><strong id="accountFollowingCount">—</strong><span>Following</span></button><div class="account-stat"><strong id="accountPostCount">—</strong><span>Posts &amp; Sparks</span></div></div></div>
    <section class="profile-posts-section"><div class="profile-posts-heading"><h3>Your space</h3><span>Posts, Sparks, Stories &amp; saved moments</span></div><div class="profile-space-tabs"><button class="active" type="button" data-profile-tab="posts">Your posts</button><button type="button" data-profile-tab="saved">Saved</button></div><div class="profile-posts-grid" id="profilePostsGrid"><div class="account-empty">Loading your posts…</div></div><div class="profile-saved-feed hidden" id="profileSavedFeed"><div class="account-empty">Your saved moments will appear here.</div></div></section>
    <div class="account-discover-card"><h3>Find people</h3><form class="account-search-row" id="accountSearchForm"><input id="accountSearchInput" type="search" maxlength="40" placeholder="Search Pixora usernames or names"><button class="profile-settings-button" type="submit">Search</button></form><div id="accountSearchResults"></div></div>
    <div class="account-list-card"><div class="account-list-tabs"><button class="active" data-account-list="followers">Followers</button><button data-account-list="following">Following</button></div><div class="account-user-list" id="accountUserList"><div class="account-empty">Loading your connections…</div></div></div>
  </section>`;
  document.getElementById("profileSettingsButton").addEventListener("click",()=>openSettings());
  document.querySelectorAll("[data-profile-tab]").forEach(button=>button.addEventListener("click",async()=>{
    const tab=button.dataset.profileTab;
    document.querySelectorAll("[data-profile-tab]").forEach(item=>item.classList.toggle("active",item===button));
    document.getElementById("profilePostsGrid").classList.toggle("hidden",tab!=="posts");
    const savedFeed=document.getElementById("profileSavedFeed");savedFeed.classList.toggle("hidden",tab!=="saved");
    if(tab==="saved"&&!savedFeed.dataset.loaded){
      savedFeed.textContent="Loading saved moments…";
      try{const response=await fetch("/api/posts?type=saved",{credentials:"same-origin",cache:"no-store"}),payload=await response.json();if(!response.ok)throw new Error(payload.error||"Could not load saved moments.");savedFeed.replaceChildren();if(!payload.posts.length){const empty=document.createElement("div");empty.className="account-empty";empty.textContent="Nothing saved yet. Save a post or Spark and it will appear here.";savedFeed.append(empty);}else savedFeed.append(window.PixoraReels.makeGrid(payload.posts));savedFeed.dataset.loaded="true";}
      catch(error){savedFeed.textContent=error.message;}
    }
  }));
  try{
    const response=await fetch("/api/account",{credentials:"same-origin",cache:"no-store"});
    const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not load your account.");
    const user=data.user||{},mark=initials(user.displayName,user.username);pixoraAvatarUrl=user.avatarUrl||null;emnityAvatarUrl=user.emnityAvatarUrl||emnityAvatarUrl;
    setAvatar("accountPageAvatar",user.avatarUrl||mark);
    if(user.avatarUrl)["accountAvatar","accountOptionAvatar","profileAvatar","settingsAvatar"].forEach(id=>setAvatar(id,user.avatarUrl));
    document.getElementById("accountPageName").textContent=user.displayName||user.username||"Your account";
    const avatarSourceLabel=document.getElementById("avatarSourceLabel");if(avatarSourceLabel)avatarSourceLabel.textContent=user.avatarSource==="custom"?"Using a custom Pixora picture":"Using your Emnity picture";
    document.getElementById("accountPageUsername").textContent="@"+(user.username||"");
    document.getElementById("accountFollowerCount").textContent=data.stats.followers;
    document.getElementById("accountFollowingCount").textContent=data.stats.following;
    document.getElementById("accountPostCount").textContent=data.stats.posts;
    setAvatar("settingsAvatar",user.avatarUrl||emnityAvatarUrl||mark);
    document.getElementById("settingsDisplayName").textContent=user.displayName||user.username;
    document.getElementById("settingsUsername").textContent="@"+user.username;
    document.getElementById("settingsSiteRole").textContent=user.siteRole||"Member";
    const profilePostsGrid=document.getElementById("profilePostsGrid");
    try{
      const ownResponse=await fetch("/api/posts?type=mine",{credentials:"same-origin",cache:"no-store"});
      const ownData=await ownResponse.json();if(!ownResponse.ok)throw new Error(ownData.error||"Could not load your posts.");
      profilePostsGrid.replaceChildren();
      if(!ownData.posts.length){const empty=document.createElement("div");empty.className="account-empty profile-posts-empty";empty.textContent="You haven't shared anything yet. Your posts, Sparks, and Stories will appear here.";profilePostsGrid.append(empty);}
      for(const post of ownData.posts){
        const tile=document.createElement("article");tile.className="profile-content-tile";tile.dataset.postId=post.id;tile.addEventListener("click",event=>{if(event.target.closest(".profile-content-menu-wrap"))return;const at=ownData.posts.indexOf(post);if(at>-1)window.PixoraReels?.openViewer(ownData.posts,at);});
        const media=post.resourceType==="video"?document.createElement("video"):document.createElement("img");
        media.className="profile-content-media";media.src=post.secureUrl+(post.resourceType==="video"?"#t=0.1":"");
        if(post.resourceType==="video"){media.muted=true;media.playsInline=true;media.preload="metadata";}
        else{media.alt=post.caption||"Your Pixora post";media.loading="lazy";}
        tile.append(media);
        const type=document.createElement("span");type.className="profile-content-type";type.textContent=post.contentType==="spark"?"Spark":post.contentType==="story"?"Story":"Post";tile.append(type);
        const menuWrap=document.createElement("div");menuWrap.className="profile-content-menu-wrap";
        const dots=document.createElement("button");dots.type="button";dots.className="profile-content-dots";dots.textContent="⋯";dots.setAttribute("aria-label","More options");dots.title="More options";
        const menu=document.createElement("div");menu.className="profile-content-menu hidden";
        const remove=document.createElement("button");remove.type="button";remove.className="profile-content-delete";remove.textContent="Delete";
        remove.addEventListener("click",async()=>{
          if(!window.confirm("Delete this "+(post.contentType==="spark"?"Spark":post.contentType==="story"?"Story":"post")+" permanently?"))return;
          remove.disabled=true;
          try{const response=await fetch("/api/posts/"+encodeURIComponent(post.id),{method:"DELETE",credentials:"same-origin",headers:{Accept:"application/json"}}),payload=await response.json();if(!response.ok)throw new Error(payload.error||"Could not delete content.");tile.remove();const at=ownData.posts.indexOf(post);if(at>-1)ownData.posts.splice(at,1);const count=document.getElementById("accountPostCount");count.textContent=Math.max(0,Number(count.textContent||0)-1);showToast("Content deleted.");}
          catch(error){remove.disabled=false;showToast(error.message);}
        });
        dots.addEventListener("click",event=>{event.stopPropagation();document.querySelectorAll(".profile-content-menu").forEach(other=>{if(other!==menu)other.classList.add("hidden");});menu.classList.toggle("hidden");});
        menu.append(remove);menuWrap.append(dots,menu);tile.append(menuWrap);profilePostsGrid.append(tile);
      }
    }catch(error){profilePostsGrid.textContent=error.message;showToast(error.message);}
    let activeList="followers";
    const renderList=(kind,items)=>{
      activeList=kind;
      document.querySelectorAll("[data-account-list]").forEach(button=>button.classList.toggle("active",button.dataset.accountList===kind));
      const list=document.getElementById("accountUserList");list.replaceChildren();
      if(!items.length){const empty=document.createElement("div");empty.className="account-empty";empty.textContent=kind==="followers"?"No followers yet.":"You're not following anyone yet.";list.append(empty);return;}
      for(const person of items){
        const row=document.createElement("div");row.className="account-user-row";
        const avatar=document.createElement("span");avatar.className="avatar";setAvatarElement(avatar,person.avatarUrl,person.displayName,person.username);
        const copy=document.createElement("div");copy.className="account-user-copy";
        const name=document.createElement("strong");name.textContent=person.displayName||person.username;
        const handle=document.createElement("small");handle.textContent="@"+person.username;copy.append(name,handle);
        const follow=document.createElement("button");follow.className="account-follow-button"+(person.following?" following":"");follow.textContent=person.following?"Following":"Follow";follow.dataset.followUsername=person.username;
        row.append(avatar,copy,follow);list.append(row);
      }
    };
    const followers=data.followers||[],following=data.following||[];
    renderList(activeList,followers);
    document.querySelectorAll("[data-account-list]").forEach(button=>button.addEventListener("click",()=>renderList(button.dataset.accountList,button.dataset.accountList==="followers"?followers:following)));
    document.getElementById("accountSearchForm").addEventListener("submit",async event=>{
      event.preventDefault();const query=document.getElementById("accountSearchInput").value.trim(),results=document.getElementById("accountSearchResults");
      if(!query){results.replaceChildren();return;}
      results.textContent="Searching…";
      try{
        const found=await fetch("/api/users?search="+encodeURIComponent(query),{credentials:"same-origin",cache:"no-store"}),payload=await found.json();if(!found.ok)throw new Error(payload.error||"Search failed.");
        results.replaceChildren();if(!payload.users.length){const empty=document.createElement("div");empty.className="account-empty";empty.textContent="No Pixora accounts found.";results.append(empty);return;}
        payload.users.forEach(person=>{
          const row=document.createElement("div");row.className="account-user-row";
          const avatar=document.createElement("span");avatar.className="avatar";setAvatarElement(avatar,person.avatarUrl,person.displayName,person.username);
          const copy=document.createElement("div");copy.className="account-user-copy";const name=document.createElement("strong");name.textContent=person.displayName;const handle=document.createElement("small");handle.textContent="@"+person.username;copy.append(name,handle);
          const follow=document.createElement("button");follow.className="account-follow-button"+(person.following?" following":"");follow.textContent=person.following?"Following":"Follow";follow.dataset.followUsername=person.username;
          row.append(avatar,copy,follow);results.append(row);
        });
      }catch(error){results.textContent=error.message;}
    });
    column.onclick=async event=>{
      const button=event.target.closest("[data-follow-username]");if(!button)return;
      button.disabled=true;
      try{const result=await fetch("/api/users/"+encodeURIComponent(button.dataset.followUsername)+"/follow",{method:"POST",credentials:"same-origin",headers:{Accept:"application/json"}}),payload=await result.json();if(!result.ok)throw new Error(payload.error||"Could not update follow.");showToast(payload.locked?"You're connected through Emnity, so this follow stays on.":payload.following?"Following @"+button.dataset.followUsername:"Unfollowed @"+button.dataset.followUsername);await loadProfile();}
      catch(error){button.disabled=false;showToast(error.message);}
    };
  }catch(error){column.innerHTML='<div class="empty-feed"><h2>Could not load your account</h2><p>Refresh the page and try again.</p></div>';showToast(error.message);}
}
async function savePixoraAvatar(file){
 if(!file)throw new Error("Choose an image first.");
 const allowed=["image/jpeg","image/png","image/webp"];
 if(!allowed.includes(file.type))throw new Error("Use a JPG, PNG, or WebP image.");
 if(file.size>8*1024*1024)throw new Error("Profile pictures must be 8 MB or smaller.");
 const signResponse=await fetch("/api/cloudinary/signature",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({resourceType:"image",purpose:"avatar"})});
 const signed=await signResponse.json();if(!signResponse.ok)throw new Error(signed.error||"Could not prepare the upload.");
 const form=new FormData();form.append("file",file);form.append("api_key",signed.apiKey);form.append("timestamp",String(signed.timestamp));form.append("upload_preset",signed.uploadPreset);form.append("folder",signed.folder);form.append("allowed_formats",signed.allowedFormats);form.append("signature",signed.signature);
 const upload=await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(signed.cloudName)+"/image/upload",{method:"POST",body:form});
 const asset=await upload.json();if(!upload.ok||!asset.public_id)throw new Error(asset.error?.message||"Image upload failed.");
 const save=await fetch("/api/account/avatar",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({mode:"custom",publicId:asset.public_id})});
 const result=await save.json();if(!save.ok)throw new Error(result.error||"Could not save your profile picture.");
 pixoraAvatarUrl=result.avatarUrl;return result;
}
async function useEmnityAvatar(){
 const response=await fetch("/api/account/avatar",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({mode:"emnity"})});
 const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not sync your Emnity picture.");
 pixoraAvatarUrl=null;return data;
}
function openSettings(tab="personal"){
  const backdrop=document.getElementById("settingsBackdrop");if(backdrop.classList.contains("hidden"))window.PixoraReels?.onOverlay?.(true);backdrop.classList.remove("hidden");backdrop.setAttribute("aria-hidden","false");
  document.querySelectorAll("[data-settings-tab]").forEach(button=>button.classList.toggle("active",button.dataset.settingsTab===tab));
  document.querySelectorAll("[data-settings-panel]").forEach(panel=>panel.classList.toggle("hidden",panel.dataset.settingsPanel!==tab));
}
function closeSettings(){const backdrop=document.getElementById("settingsBackdrop");if(!backdrop.classList.contains("hidden"))window.PixoraReels?.onOverlay?.(false);backdrop.classList.add("hidden");backdrop.setAttribute("aria-hidden","true");}
document.getElementById("settingsClose").addEventListener("click",closeSettings);
document.getElementById("avatarFile").addEventListener("change",async event=>{
 const file=event.target.files&&event.target.files[0];if(!file)return;
 const button=document.getElementById("avatarUploadButton"),status=document.getElementById("avatarStatus");button.disabled=true;button.textContent="Uploading…";status.textContent="Uploading your Pixora profile picture…";
 try{const data=await savePixoraAvatar(file);["accountAvatar","accountOptionAvatar","profileAvatar","settingsAvatar","accountPageAvatar"].forEach(id=>setAvatar(id,data.avatarUrl));status.textContent="Your Pixora picture is saved and is separate from Emnity.";const label=document.getElementById("avatarSourceLabel");if(label)label.textContent="Using a custom Pixora picture";showToast("Pixora profile picture updated.");}
 catch(error){status.textContent=error.message;showToast(error.message);}
 finally{button.disabled=false;button.textContent="Upload picture";event.target.value="";}
});
document.getElementById("avatarUploadButton").addEventListener("click",()=>document.getElementById("avatarFile").click());
document.getElementById("avatarSyncButton").addEventListener("click",async()=>{
 const button=document.getElementById("avatarSyncButton"),status=document.getElementById("avatarStatus");button.disabled=true;status.textContent="Syncing your Emnity profile picture…";
 try{const data=await useEmnityAvatar();const mark=initials(signedInUser?.displayName,signedInUser?.username);["accountAvatar","accountOptionAvatar","profileAvatar","settingsAvatar","accountPageAvatar"].forEach(id=>setAvatar(id,data.avatarUrl||mark));status.textContent="Your Pixora picture now matches Emnity.";const label=document.getElementById("avatarSourceLabel");if(label)label.textContent="Using your Emnity picture";showToast("Synced your Emnity profile picture.");}
 catch(error){status.textContent=error.message;showToast(error.message);}
 finally{button.disabled=false;}
});

document.getElementById("settingsBackdrop").addEventListener("click",event=>{if(event.target.id==="settingsBackdrop")closeSettings();});
document.querySelectorAll("[data-settings-tab]").forEach(button=>button.addEventListener("click",()=>openSettings(button.dataset.settingsTab)));
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeSettings();});

async function signOutOfPixora(button,idleLabel){
  button.disabled=true;button.textContent="Signing out…";
  try{
    const response=await fetch("/api/logout",{method:"POST",credentials:"same-origin",headers:{Accept:"application/json"}});
    if(!response.ok)throw new Error("Sign-out failed.");window.location.assign("/login");
  }catch(error){button.disabled=false;button.textContent=idleLabel;showToast("Couldn't sign out. Please try again.");console.error("Pixora sign-out failed:",error);}
}
document.getElementById("signOutButton").addEventListener("click",event=>signOutOfPixora(event.currentTarget,"↗ Sign out of Pixora"));
document.getElementById("settingsSignOut")?.addEventListener("click",event=>signOutOfPixora(event.currentTarget,"Sign out of Pixora"));

const studioBackdrop=document.getElementById("studioBackdrop");
const mediaFile=document.getElementById("mediaFile");
const studioUpload=document.getElementById("studioUpload");
const studioStatus=document.getElementById("studioStatus");
const studioPreviewWrap=document.getElementById("studioPreviewWrap");
const imagePreview=document.getElementById("studioImagePreview");
const videoPreview=document.getElementById("studioVideoPreview");
const contentType=document.getElementById("contentType");
let selectedMedia=null,previewUrl=null,videoDuration=0;
function resetStudio(){
 clearPreviewUrl();selectedMedia=null;videoDuration=0;mediaFile.value="";document.getElementById("videoTrimControls").classList.add("hidden");document.getElementById("studioCaption").value="";document.getElementById("studioOverlay").value="";contentType.value="post";
 studioPreviewWrap.classList.add("hidden");imagePreview.classList.add("hidden");videoPreview.classList.add("hidden");
 imagePreview.removeAttribute("src");videoPreview.pause();videoPreview.removeAttribute("src");videoPreview.load();
 document.getElementById("studioOverlayPreview").textContent="";document.getElementById("studioOverlayPreview").classList.remove("visible");
 studioUpload.disabled=true;studioUpload.textContent="Publish";studioStatus.textContent="Your media will be uploaded securely and saved to your Pixora feed when you publish.";
 contentType.querySelector('option[value="spark"]').disabled=true;
}
function closeStudio(){const wasOpen=!studioBackdrop.classList.contains("hidden");if(wasOpen)window.PixoraReels?.onOverlay?.(false);studioBackdrop.classList.add("hidden");studioBackdrop.setAttribute("aria-hidden","true");resetStudio();}
function openStudio(type="post"){
  if(!signedInUser){showToast("Your Emnity account is still loading. Refresh if this continues.");return;}
  contentType.value=type;
  studioBackdrop.classList.remove("hidden");studioBackdrop.setAttribute("aria-hidden","false");window.PixoraReels?.onOverlay?.(true);
}
function clearPreviewUrl(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;}
document.getElementById("createButton").addEventListener("click",()=>openStudio("post"));
document.getElementById("mobileCreate")?.addEventListener("click",()=>openStudio("post"));
function canTrimVideo(){return !!(HTMLVideoElement.prototype.captureStream||HTMLVideoElement.prototype.mozCaptureStream)&&!!window.MediaRecorder;}
document.getElementById("addStory").addEventListener("click",()=>openStudio("story"));
document.getElementById("studioClose").addEventListener("click",closeStudio);
document.getElementById("studioCancel").addEventListener("click",closeStudio);
studioBackdrop.addEventListener("click",event=>{if(event.target===studioBackdrop)closeStudio();});
document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!studioBackdrop.classList.contains("hidden"))closeStudio();});

mediaFile.addEventListener("change",()=>{
  clearPreviewUrl();selectedMedia=mediaFile.files&&mediaFile.files[0]?mediaFile.files[0]:null;
  studioUpload.disabled=!selectedMedia;studioUpload.textContent="Publish";
  if(!selectedMedia){studioPreviewWrap.classList.add("hidden");return;}
  const allowed=["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/quicktime","video/webm"];
  if(!allowed.includes(selectedMedia.type)){
    selectedMedia=null;mediaFile.value="";studioUpload.disabled=true;
    studioStatus.textContent="That file type isn't supported. Choose a JPG, PNG, WEBP, GIF, MP4, MOV, or WEBM file.";return;
  }
  if(selectedMedia.size>50*1024*1024){
    selectedMedia=null;mediaFile.value="";studioUpload.disabled=true;
    studioStatus.textContent="That file is larger than the 50 MB limit. Choose a smaller file.";return;
  }
  const isVideo=selectedMedia.type.startsWith("video/");
  contentType.querySelector('option[value="spark"]').disabled=!isVideo;
  if(!isVideo&&contentType.value==="spark")contentType.value="post";
  previewUrl=URL.createObjectURL(selectedMedia);studioPreviewWrap.classList.remove("hidden");
  imagePreview.classList.toggle("hidden",isVideo);videoPreview.classList.toggle("hidden",!isVideo);
  if(isVideo){videoPreview.src=previewUrl;imagePreview.removeAttribute("src");document.getElementById("videoTrimControls").classList.toggle("hidden",!canTrimVideo());videoPreview.onloadedmetadata=()=>{videoDuration=videoPreview.duration||0;document.getElementById("videoTrimStart").value="0";document.getElementById("videoTrimEnd").value=videoDuration.toFixed(1);document.getElementById("videoTrimEnd").max=String(videoDuration);document.getElementById("videoTrimStart").max=String(videoDuration);document.getElementById("videoTrimHint").textContent="Video length: "+videoDuration.toFixed(1)+" seconds. Set the start and end points.";};}else{document.getElementById("videoTrimControls").classList.add("hidden");imagePreview.src=previewUrl;videoPreview.pause();videoPreview.removeAttribute("src");videoPreview.load();}
  studioStatus.textContent=selectedMedia.name+" selected · "+(selectedMedia.size/(1024*1024)).toFixed(1)+" MB.";
});
document.getElementById("studioOverlay").addEventListener("input",event=>{
  const preview=document.getElementById("studioOverlayPreview");
  preview.textContent=event.target.value;preview.classList.toggle("visible",Boolean(event.target.value.trim()));
});

async function getTrimmedVideoFile(){
 if(!selectedMedia?.type.startsWith("video/"))return selectedMedia;
 const start=Math.max(0,Math.min(videoDuration,Number(document.getElementById("videoTrimStart").value)||0));
 const end=Math.max(start,Math.min(videoDuration,Number(document.getElementById("videoTrimEnd").value)||videoDuration));
 if(end-start<0.5)throw new Error("Choose at least half a second of video.");
 if(start===0&&Math.abs(end-videoDuration)<0.15)return selectedMedia;
 const capture=videoPreview.captureStream?.();
 if(!capture||!window.MediaRecorder)throw new Error("Video trimming isn't available on this device. Clear the trim times to post the full video.");
 await new Promise(resolve=>{if(videoPreview.readyState>=1)resolve();else videoPreview.addEventListener("loadedmetadata",resolve,{once:true});});
 videoPreview.pause();videoPreview.currentTime=start;
 await new Promise(resolve=>videoPreview.addEventListener("seeked",resolve,{once:true}));
 const chunks=[],recorder=new MediaRecorder(capture);
 const result=new Promise((resolve,reject)=>{recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onerror=()=>reject(new Error("Couldn't trim this video. Try another file."));recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||"video/webm"}));});
 recorder.start(200);
 const stop=()=>{if(recorder.state!=="inactive")recorder.stop();videoPreview.pause();};
 videoPreview.addEventListener("timeupdate",function onTime(){if(videoPreview.currentTime>=end){videoPreview.removeEventListener("timeupdate",onTime);stop();}});
 await videoPreview.play();
 const blob=await result;
 capture.getTracks().forEach(track=>track.stop());
 return new File([blob],"pixora-trimmed.webm",{type:blob.type||"video/webm",lastModified:Date.now()});
}
studioUpload.addEventListener("click",async()=>{
  if(!selectedMedia||!signedInUser)return;
  const selectedType=contentType.value;
  if(selectedType==="spark"&&(!selectedMedia.type.startsWith("video/")||!["video/mp4","video/quicktime","video/webm"].includes(selectedMedia.type))){
    studioStatus.textContent="Sparks must be supported video files (MP4, MOV, or WEBM).";return;
  }
  studioUpload.disabled=true;studioUpload.textContent="Publishing…";studioStatus.textContent="Preparing your video…";
  try{
    const uploadMedia=await getTrimmedVideoFile();
    const resourceType=uploadMedia.type.startsWith("video/")?"video":"image";
    const signatureResponse=await fetch("/api/cloudinary/signature",{
      method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},
      body:JSON.stringify({resourceType})
    });
    const signatureData=await signatureResponse.json();
    if(!signatureResponse.ok)throw new Error(signatureData.error||"Could not prepare the upload.");
    const formData=new FormData();
    formData.append("file",uploadMedia);formData.append("api_key",signatureData.apiKey);
    formData.append("timestamp",String(signatureData.timestamp));formData.append("folder",signatureData.folder);
    formData.append("upload_preset",signatureData.uploadPreset);formData.append("allowed_formats",signatureData.allowedFormats);
    formData.append("signature",signatureData.signature);
    studioStatus.textContent="Uploading media securely…";
    const uploadResponse=await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(signatureData.cloudName)+"/"+resourceType+"/upload",{method:"POST",body:formData});
    const uploadData=await uploadResponse.json();
    if(!uploadResponse.ok)throw new Error(uploadData.error&&uploadData.error.message?uploadData.error.message:"Cloudinary upload failed.");
    studioStatus.textContent="Saving your Pixora "+(selectedType==="spark"?"Spark":selectedType==="story"?"Story":"post")+"…";
    const publishResponse=await fetch("/api/posts",{
      method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json",Accept:"application/json"},
      body:JSON.stringify({publicId:uploadData.public_id,resourceType:uploadData.resource_type,contentType:selectedType,
        caption:document.getElementById("studioCaption").value,overlayText:document.getElementById("studioOverlay").value})
    });
    const publishData=await publishResponse.json();
    if(!publishResponse.ok)throw new Error(publishData.error||"Your media uploaded, but Pixora couldn't publish it.");
    const publishedType=selectedType;closeStudio();showToast(publishedType==="spark"?"Spark published!":publishedType==="story"?"Story published!":"Post published!");
    if(publishedType==="story"){await loadStories();if(isTouchLayout()&&activeView!=="explore")setView("home");}else if(publishedType==="spark"){setView("sparks");if(!isTouchLayout())await loadHomeSparks();}else if(isTouchLayout()||activeView!=="home"){setView("home");}else{await loadPosts("all");}
  }catch(error){
    studioStatus.textContent=error.message||"Publishing failed. Please try again.";
    studioUpload.disabled=false;studioUpload.textContent="Try again";
    console.error("Pixora publishing failed:",error);
  }
});

async function postAction(url,body){
 const options={method:"POST",credentials:"same-origin",headers:{Accept:"application/json"}};
 if(body){options.headers["Content-Type"]="application/json";options.body=JSON.stringify(body);}
 const response=await fetch(url,options),data=await response.json();
 if(!response.ok)throw new Error(data.error||"Action failed.");return data;
}
function makeAction(label,symbol,count,active){
 const paths={like:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.8c0 5.2-8.8 11-8.8 11s-8.8-5.8-8.8-11A4.8 4.8 0 0 1 12 6.3a4.8 4.8 0 0 1 8.8 2.5Z"/></svg>',comment:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.3a7.7 7.7 0 0 1-7.7 7.7H5l1.2-3.2a7.7 7.7 0 1 1 14.3-4.2Z"/></svg>',share:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5"/><path d="M5 13v7h14v-7"/></svg>',save:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4z"/></svg>'};
 const button=document.createElement("button");button.type="button";button.className="engagement-button"+(active?" is-active":"");button.setAttribute("aria-label",label);button.title=label;
 const icon=document.createElement("span");icon.className="engagement-icon";icon.innerHTML=paths[symbol]||"";
 const name=document.createElement("span");name.textContent=label;button.append(icon,name);
 if(count!==null){const n=document.createElement("small");n.className="engagement-count";n.textContent=count||0;button.append(n);}
 return button;
}
async function showComments(postId,container){
 container.replaceChildren();
 const response=await fetch("/api/posts/"+postId+"/comments",{credentials:"same-origin"});
 const data=await response.json();if(!response.ok)throw new Error(data.error||"Comments unavailable.");
 if(!data.comments.length){container.textContent="No comments yet.";return;}
 data.comments.forEach(c=>{const p=document.createElement("p");const b=document.createElement("b");b.textContent="@"+c.username+" ";p.append(b,document.createTextNode(c.body));container.append(p);});
}
function openUserProfile(username){
 selectedPublicUsername=String(username||"").trim();
 if(!selectedPublicUsername)return;
 setView("userProfile");
}
async function loadPublicProfile(username){
 const column=document.getElementById("feedColumn"),requestId=++feedRequestSequence;
 column.replaceChildren();
 try{
  const response=await fetch("/api/users/"+encodeURIComponent(username),{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
  const data=await response.json();if(!response.ok)throw new Error(data.error||"That profile couldn't be loaded.");
  if(requestId!==feedRequestSequence||activeView!=="userProfile")return;
  const page=document.createElement("section");page.className="account-page";
  const card=document.createElement("div");card.className="account-profile-card";
  const top=document.createElement("div");top.className="account-profile-top";
  const avatar=document.createElement("span");avatar.className="avatar account-profile-avatar";avatar.id="publicProfileAvatar";avatar.textContent=initials(data.user.displayName,data.user.username);
  const identity=document.createElement("div");identity.className="account-profile-identity";
  const name=document.createElement("h2");name.textContent=data.user.displayName||data.user.username;
  const handle=document.createElement("p");handle.textContent="@"+data.user.username;identity.append(name,handle);
  const follow=document.createElement("button");follow.type="button";follow.className="profile-settings-button";follow.textContent=data.isSelf?"Your profile":data.following?"Following":"Follow";follow.disabled=!!data.isSelf;
  if(!data.isSelf)follow.addEventListener("click",async()=>{follow.disabled=true;try{const result=await fetch("/api/users/"+encodeURIComponent(data.user.username)+"/follow",{method:"POST",credentials:"same-origin",headers:{Accept:"application/json"}}),payload=await result.json();if(!result.ok)throw new Error(payload.error||"Could not update follow.");showToast(payload.locked?"You're connected through Emnity, so this follow stays on.":payload.following?"Following @"+data.user.username:"Unfollowed @"+data.user.username);loadPublicProfile(data.user.username);}catch(error){follow.disabled=false;showToast(error.message);}});
  top.append(avatar,identity,follow);
  if(!data.isSelf){const msg=document.createElement("button");msg.type="button";msg.className="profile-settings-button profile-message-button";msg.textContent="Message";msg.addEventListener("click",async()=>{msg.disabled=true;try{const result=await postAction("/api/conversations",{username:data.user.username});setView("messages",String(result.conversationId));}catch(error){msg.disabled=false;showToast(error.message);}});top.append(msg);}
  const stats=document.createElement("div");stats.className="account-stats";
  [["Posts & Sparks",data.counts.posts],["Followers",data.counts.followers],["Following",data.counts.following]].forEach(([label,value])=>{const item=document.createElement("div");item.className="account-stat";const strong=document.createElement("strong");strong.textContent=String(value);const small=document.createElement("span");small.textContent=label;item.append(strong,small);stats.append(item);});
  card.append(top,stats);page.append(card);
  const heading=document.createElement("div");heading.className="profile-posts-heading";const h3=document.createElement("h3");h3.textContent="Posts & Sparks";heading.append(h3);page.append(heading);
  const posts=document.createElement("div");posts.className="profile-public-posts";
  if(!data.posts.length){const empty=document.createElement("div");empty.className="account-empty";empty.textContent="No posts or Sparks yet.";posts.append(empty);}
  else posts.append(window.PixoraReels.makeGrid(data.posts));
  page.append(posts);column.append(page);
  if(data.user.avatarUrl)setAvatar("publicProfileAvatar",data.user.avatarUrl);
 }catch(error){if(requestId!==feedRequestSequence||activeView!=="userProfile")return;const empty=document.createElement("div");empty.className="empty-feed";empty.textContent=error.message;column.append(empty);}
}
function createPostCard(post){
 const spark=post.contentType==="spark",card=document.createElement("article");
 card.className="published-card"+(spark?" spark-card":"");card.dataset.postId=post.id;
 const header=document.createElement("div");header.className="published-header";
 const author=document.createElement("button");author.type="button";author.className="published-author published-author-link";author.setAttribute("aria-label","Open @"+post.username+" profile");
 const avatar=document.createElement("span");avatar.className="avatar published-author-avatar";
 if(post.avatarUrl){const picture=document.createElement("img");picture.src=post.avatarUrl;picture.alt="";picture.loading="lazy";avatar.append(picture);}else avatar.textContent=initials(post.displayName,post.username);
 const identity=document.createElement("span");identity.className="published-author-identity";
 const name=document.createElement("strong"),handle=document.createElement("small");
 name.textContent=post.displayName||post.username;handle.textContent="@"+post.username+" · "+new Date(post.createdAt).toLocaleString();
 identity.append(name,handle);author.append(avatar,identity);author.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();openUserProfile(post.username);});header.append(author);
 const media=document.createElement(post.resourceType==="video"?"video":"img");media.className="published-media";media.src=post.secureUrl;
 if(post.resourceType==="video"){media.playsInline=true;media.preload="metadata";if(spark){media.autoplay=false;media.removeAttribute("autoplay");media.muted=!sparksSoundEnabled();media.defaultMuted=!sparksSoundEnabled();media.loop=true;media.playsInline=true;media.setAttribute("playsinline","");media.setAttribute("webkit-playsinline","");media.preload="metadata";}else media.controls=true;}
 else{media.alt=post.caption||"Pixora post";media.loading="lazy";}
 const wrap=document.createElement("div");wrap.className="published-media-wrap";wrap.append(media);
 if(spark&&post.resourceType==="video"){
  const sound=document.createElement("button");sound.type="button";sound.className="spark-sound";sound.textContent="Sound on";sound.setAttribute("aria-label","Turn sound off");
  const syncSound=()=>{sound.textContent=media.muted?"Sound off":"Sound on";sound.setAttribute("aria-label",media.muted?"Turn sound on":"Turn sound off");};
  const playback=document.createElement("button");playback.type="button";playback.className="spark-playback-toggle";playback.setAttribute("aria-label","Play video");
  const syncPlayback=()=>{playback.innerHTML=media.paused?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM15 5h4v14h-4z"/></svg>';playback.setAttribute("aria-label",media.paused?"Play video":"Pause video");playback.title=media.paused?"Play":"Pause";playback.classList.toggle("is-paused",media.paused);playback.dataset.state=media.paused?"paused":"playing";};
  const startPlayback=()=>{media.muted=!sparksSoundEnabled();media.defaultMuted=!sparksSoundEnabled();const attempt=media.play();if(attempt&&typeof attempt.catch==="function")attempt.catch(()=>{if(sparksSoundEnabled()){media.muted=true;media.play().catch(()=>{});}syncPlayback();syncSound();});};
  playback.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();if(media.paused)startPlayback();else media.pause();});
  sound.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();const enabled=media.muted;setSparksSoundEnabled(enabled);media.muted=!enabled;media.defaultMuted=!enabled;syncSound();if(enabled&&media.paused)startPlayback();});
  media.addEventListener("click",event=>{event.preventDefault();event.stopPropagation();if(media.paused)startPlayback();else media.pause();});
  media.addEventListener("play",()=>{syncPlayback();syncSound();});media.addEventListener("pause",syncPlayback);media.addEventListener("volumechange",syncSound);media.addEventListener("ended",syncPlayback);
  syncPlayback();syncSound();wrap.append(sound,playback);
 }
 if(post.overlayText){const overlay=document.createElement("div");overlay.className="published-overlay";overlay.textContent=post.overlayText;wrap.append(overlay);}
 let messageButton=null;
 if(spark){
  messageButton=document.createElement("button");messageButton.type="button";messageButton.className="spark-message-poster";messageButton.textContent="Message the poster";
  messageButton.addEventListener("click",async event=>{
   event.preventDefault();event.stopPropagation();
   if(!signedInUser?.username){showToast("Your Pixora account is still loading. Try again in a moment.");return;}
   if(String(post.username).toLowerCase()===String(signedInUser.username).toLowerCase()){showToast("You can’t message yourself.");return;}
   messageButton.disabled=true;
   try{
    const result=await postAction("/api/conversations",{username:String(post.username||"").trim().replace(/^@/,"")});
    if(!result.conversationId)throw new Error("Pixora didn't return a conversation. Please try again.");
    setView("messages",String(result.conversationId));
   }catch(error){showToast(error.message||"Could not start this conversation.");}
   finally{messageButton.disabled=false;}
  });
 }
 const like=makeAction("Like","like",post.likeCount,post.liked),comment=makeAction("Comment","comment",post.commentCount),share=makeAction("Share","share",post.shareCount),save=makeAction("Save","save",post.saveCount,post.saved);
 if(post.isOwner){
  const remove=document.createElement("button");remove.type="button";remove.className="delete-content-button";remove.textContent="⋯";remove.setAttribute("aria-label","Delete your content");remove.title="Delete";
  remove.addEventListener("click",async()=>{if(!window.confirm("Delete this "+(spark?"Spark":"post")+"? This permanently removes it from Pixora."))return;remove.disabled=true;try{const response=await fetch("/api/posts/"+encodeURIComponent(post.id),{method:"DELETE",credentials:"same-origin",headers:{Accept:"application/json"}}),data=await response.json();if(!response.ok)throw new Error(data.error||"Could not delete content.");card.remove();showToast("Content deleted.");}catch(error){remove.disabled=false;showToast(error.message);}});
  header.append(remove);
 }
 like.addEventListener("click",async()=>{try{const d=await postAction("/api/posts/"+post.id+"/like");post.liked=d.liked;post.likeCount=d.likeCount;like.classList.toggle("is-active",d.liked);like.querySelector(".engagement-count").textContent=d.likeCount;}catch(e){showToast(e.message);}});
 const comments=document.createElement("div");comments.className="comments-panel hidden";
 comment.addEventListener("click",()=>{comments.classList.toggle("hidden");form.classList.toggle("hidden");if(!comments.dataset.loaded)showComments(post.id,comments).then(()=>comments.dataset.loaded="1").catch(e=>showToast(e.message));});
 share.addEventListener("click",()=>window.PixoraReels.sharePost(post,count=>{share.querySelector(".engagement-count").textContent=count;}));
 save.addEventListener("click",async()=>{try{const d=await postAction("/api/posts/"+post.id+"/save");post.saved=d.saved;post.saveCount=Math.max(0,(post.saveCount||0)+(d.saved?1:-1));save.classList.toggle("is-active",d.saved);save.querySelector(".engagement-count").textContent=post.saveCount;save.classList.toggle("is-active",d.saved);showToast(d.saved?"Saved!":"Removed from Saved");}catch(e){showToast(e.message);}});
 const caption=document.createElement("p");caption.className="published-caption";const user=document.createElement("strong");user.textContent=post.username+" ";caption.append(user,document.createTextNode(post.caption||""));
 card.append(header,wrap);if(messageButton)card.append(messageButton);if(post.caption||spark)card.append(caption);
 if(spark){const rail=document.createElement("div");rail.className="spark-action-rail";rail.append(like,comment,share,save);card.append(rail);}
 else{const actions=document.createElement("div");actions.className="post-engagement";actions.append(like,comment,share,save);card.append(actions);}
 const form=document.createElement("form");form.className="comment-form hidden";const input=document.createElement("input");input.placeholder="Add a comment…";input.maxLength=1000;input.required=true;
 const send=document.createElement("button");send.textContent="Post";send.type="submit";form.append(input,send);
 
 form.addEventListener("submit",async e=>{e.preventDefault();try{await postAction("/api/posts/"+post.id+"/comments",{body:input.value});input.value="";post.commentCount=(post.commentCount||0)+1;comment.querySelector(".engagement-count").textContent=post.commentCount;comments.dataset.loaded="";await showComments(post.id,comments);comments.dataset.loaded="1";showToast("Comment posted!");}catch(error){showToast(error.message);}});
 card.append(comments,form);return card;
}

let activeStories=[],activeStoryIndex=0;
async function loadStories(){
 const row=document.getElementById("storiesRow");row.replaceChildren();
 try{const response=await fetch("/api/stories",{credentials:"same-origin",cache:"no-store"}),data=await response.json();if(!response.ok)throw new Error(data.error||"Stories couldn't be loaded.");activeStories=data.stories||[];
 const add=document.createElement("button");add.type="button";add.className="story-add-card";add.innerHTML='<span>＋</span><small>Your story</small>';add.addEventListener("click",()=>openStudio("story"));row.append(add);
 if(!activeStories.length){const empty=document.createElement("div");empty.className="stories-empty-copy";empty.textContent="No active Stories yet. Share a photo or video — it disappears after 24 hours.";row.append(empty);return;}
 activeStories.forEach((story,index)=>{const button=document.createElement("button");button.type="button";button.className="story-card";button.setAttribute("aria-label","View story by "+story.username);const ring=document.createElement("span");ring.className="story-ring";if(story.resourceType==="video"){const video=document.createElement("video");video.src=story.secureUrl;video.muted=true;video.playsInline=true;video.preload="metadata";ring.append(video);}else{const image=document.createElement("img");image.src=story.secureUrl;image.alt="";ring.append(image);}const name=document.createElement("small");name.textContent=story.username;button.append(ring,name);button.addEventListener("click",()=>openStory(index));row.append(button);});
 }catch(error){const empty=document.createElement("div");empty.className="stories-empty-copy";empty.textContent=error.message;row.append(empty);}
 finally{window.PixoraReels?.onStories?.(activeStories.length);}
}
let storyTimer=null;
function clearStoryTimer(){clearTimeout(storyTimer);storyTimer=null;}
function openStory(index){if(!activeStories.length)return;activeStoryIndex=(index+activeStories.length)%activeStories.length;renderStoryViewer();const modal=document.getElementById("storyViewer");modal.classList.remove("hidden");modal.setAttribute("aria-hidden","false");}
function goStory(delta){
  const next=activeStoryIndex+delta;
  if(next>=activeStories.length){closeStoryViewer();return;}
  activeStoryIndex=Math.max(0,next);renderStoryViewer();
}
function renderStoryViewer(){
  clearStoryTimer();
  const story=activeStories[activeStoryIndex],stage=document.getElementById("storyViewerMedia"),bar=document.querySelector("#storyProgress i");
  stage.replaceChildren();
  const media=document.createElement(story.resourceType==="video"?"video":"img");media.src=story.secureUrl;media.className="story-viewer-media";
  const setBar=(percent,ms)=>{if(!bar)return;bar.style.transition=ms?"width "+ms+"ms linear":"none";bar.style.width=percent+"%";};
  setBar(0,0);
  if(story.resourceType==="video"){
    media.autoplay=true;media.muted=!sparksSoundEnabled();media.loop=false;media.playsInline=true;media.controls=false;
    media.addEventListener("timeupdate",()=>{if(media.duration)setBar(Math.min(100,media.currentTime/media.duration*100),0);});
    media.addEventListener("ended",()=>goStory(1));
    stage.append(media);
    const attempt=media.play();if(attempt&&attempt.catch)attempt.catch(()=>{media.muted=true;media.play().catch(()=>{});});
  }else{
    media.alt=story.caption||"Pixora Story";stage.append(media);
    void stage.offsetWidth;setBar(100,6000);storyTimer=setTimeout(()=>goStory(1),6000);
  }
  document.getElementById("storyViewerName").textContent=story.displayName||story.username;
  document.getElementById("storyViewerHandle").textContent="@"+story.username+" · "+new Date(story.createdAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
  document.getElementById("storyViewerCaption").textContent=story.caption||"";
}
function closeStoryViewer(){clearStoryTimer();window.PixoraReels?.onStoryClosed?.();const modal=document.getElementById("storyViewer");modal.classList.add("hidden");modal.setAttribute("aria-hidden","true");document.getElementById("storyViewerMedia").replaceChildren();}
document.getElementById("storyViewerClose").addEventListener("click",closeStoryViewer);
document.getElementById("storyViewerPrev").addEventListener("click",()=>goStory(-1));
document.getElementById("storyViewerNext").addEventListener("click",()=>goStory(1));
document.getElementById("storyViewer").addEventListener("click",event=>{if(event.target.id==="storyViewer")closeStoryViewer();});
document.getElementById("storyViewerMedia").addEventListener("click",event=>{if(!isTouchLayout())return;const box=event.currentTarget.getBoundingClientRect();goStory((event.clientX-box.left)/box.width<.3?-1:1);});
let storyTouchStartX=0,storyTouchStartY=0;
document.getElementById("storyViewer").addEventListener("touchstart",event=>{storyTouchStartX=event.changedTouches[0].clientX;storyTouchStartY=event.changedTouches[0].clientY;},{passive:true});
document.getElementById("storyViewer").addEventListener("touchend",event=>{
  const dx=event.changedTouches[0].clientX-storyTouchStartX,dy=event.changedTouches[0].clientY-storyTouchStartY;
  if(!activeStories.length)return;
  if(dy>90&&Math.abs(dy)>Math.abs(dx)*1.4){closeStoryViewer();return;}
  if(Math.abs(dx)<55)return;
  goStory(dx<0?1:-1);
},{passive:true});
document.getElementById("allStories").addEventListener("click",()=>{if(activeStories.length)openStory(0);else openStudio("story");});
document.getElementById("storiesRow").addEventListener("wheel",event=>{if(Math.abs(event.deltaY)>Math.abs(event.deltaX)){event.currentTarget.scrollLeft+=event.deltaY;event.preventDefault();}},{passive:false});
async function loadHomeSparks(){
 const column=document.getElementById("homeSparksFeed"),requestId=++homeSparksRequestSequence;
 if(!column)return;
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
 const loading=document.createElement("div");loading.className="home-sparks-empty";loading.textContent="Loading Sparks…";column.replaceChildren(loading);
 try{
  const response=await fetch("/api/posts?type=spark&limit=12",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"},signal:controller.signal});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||(response.status===401?"Sign in to view Sparks.":"Sparks couldn't be loaded."));
  if(requestId!==homeSparksRequestSequence||activeView!=="home")return;
  column.replaceChildren();
  const videoSparks=Array.isArray(data.posts)?data.posts.filter(post=>post.resourceType==="video"):[];
  if(!videoSparks.length){const empty=document.createElement("div");empty.className="home-sparks-empty";empty.textContent="No Sparks yet. Publish a short video to start the feed.";column.append(empty);return;}
  videoSparks.forEach(post=>{const card=createPostCard(post);card.classList.add("home-spark-card");const video=card.querySelector("video");if(video){video.muted=true;video.defaultMuted=true;video.loop=true;video.playsInline=true;}const caption=card.querySelector(".published-caption");if(caption){caption.setAttribute("role","link");caption.setAttribute("tabindex","0");caption.setAttribute("aria-label","Open this Spark in the Sparks feed");caption.addEventListener("click",()=>setView("sparks"));caption.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();setView("sparks");}});}column.append(card);});
  if("IntersectionObserver" in window){
   const cards=[...column.querySelectorAll(".home-spark-card")];
   let activeVideo=null;
   const pauseOthers=()=>cards.forEach(card=>{const video=card.querySelector("video");if(video&&video!==activeVideo)video.pause();});
   const observer=new IntersectionObserver(()=>{
    let best=null,bestRatio=0;
    const viewHeight=window.innerHeight||document.documentElement.clientHeight;
    cards.forEach(card=>{
     const video=card.querySelector("video");if(!video)return;
     const rect=card.getBoundingClientRect();
     const visible=Math.max(0,Math.min(rect.bottom,viewHeight)-Math.max(rect.top,0));
     const ratio=rect.height>0?visible/rect.height:0;
     if(ratio>bestRatio){bestRatio=ratio;best=video;}
    });
    if(best&&bestRatio>=.6){
     if(activeVideo!==best){if(activeVideo)activeVideo.pause();activeVideo=best;}
     pauseOthers();activeVideo.muted=true;activeVideo.play().catch(()=>{});
    }else{if(activeVideo)activeVideo.pause();activeVideo=null;pauseOthers();}
   },{threshold:[0,.1,.25,.4,.5,.6,.7,.8,.9,1]});
   cards.forEach(card=>observer.observe(card));
   document.addEventListener("visibilitychange",()=>{if(document.hidden&&activeVideo){activeVideo.pause();activeVideo=null;}});
  }
 }catch(error){
  if(requestId!==homeSparksRequestSequence||activeView!=="home")return;
  console.error("Pixora home Sparks failed:",error);
  const empty=document.createElement("div");empty.className="home-sparks-empty";
  empty.textContent=error.name==="AbortError"?"Sparks are taking too long to load. Please try refreshing.":error.message||"Sparks couldn't be loaded.";
  column.replaceChildren(empty);
 }finally{clearTimeout(timeout);}
}

let activeConversationId=null;
let exploreRequestSequence=0;
let pendingExploreQuery="",pendingExploreFocus=false;
let messagePollTimer=null,inboxState={count:0,other:0};
function stopMessagePolling(){clearInterval(messagePollTimer);messagePollTimer=null;}
function makeAvatarBubble(name,username,url){const avatar=document.createElement("span");avatar.className="avatar";setAvatarElement(avatar,url,name,username);return avatar;}
async function toggleFollowButton(button){
  const username=button.dataset.followUsername;if(!username)return;
  button.disabled=true;
  try{
    const payload=await postAction("/api/users/"+encodeURIComponent(username)+"/follow");
    button.classList.toggle("following",!!payload.following);button.textContent=payload.following?"Following":"Follow";
    showToast(payload.locked?"You're connected through Emnity, so this follow stays on.":payload.following?"Following @"+username:"Unfollowed @"+username);
  }catch(error){showToast(error.message);}
  finally{button.disabled=false;}
}
function userRow(person){
  const row=document.createElement("div");row.className="account-user-row";row.tabIndex=0;
  const copy=document.createElement("div");copy.className="account-user-copy";
  const name=document.createElement("strong");name.textContent=person.displayName||person.username;
  const handle=document.createElement("small");handle.textContent="@"+person.username;copy.append(name,handle);
  const follow=document.createElement("button");follow.type="button";follow.className="account-follow-button"+(person.following?" following":"");follow.textContent=person.following?"Following":"Follow";follow.dataset.followUsername=person.username;
  row.append(makeAvatarBubble(person.displayName,person.username,person.avatarUrl),copy,follow);
  const open=()=>openUserProfile(person.username);
  row.addEventListener("click",event=>{if(event.target.closest("[data-follow-username]"))return;open();});
  row.addEventListener("keydown",event=>{if(event.key==="Enter")open();});
  follow.addEventListener("click",()=>toggleFollowButton(follow));
  return row;
}
async function loadExplore(){
  const column=document.getElementById("feedColumn"),requestId=++exploreRequestSequence;
  column.classList.remove("sparks-mode","tt-reel-col");column.replaceChildren();
  const form=document.createElement("form");form.className="explore-search";form.setAttribute("role","search");
  form.innerHTML='<span class="explore-search-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="7.2"/><path d="m16.2 16.2 4.3 4.3"/></svg></span><input type="search" maxlength="40" placeholder="Search people and captions" aria-label="Search Pixora" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="button" class="explore-search-clear hidden" aria-label="Clear search">×</button>';
  const input=form.querySelector("input"),clear=form.querySelector("button");
  const results=document.createElement("div");results.className="explore-results";
  column.append(form,results);
  if(pendingExploreFocus){pendingExploreFocus=false;input.focus();}
  const stale=()=>requestId!==exploreRequestSequence||activeView!=="explore";
  const note=(text)=>{const empty=document.createElement("div");empty.className="empty-feed";empty.textContent=text;results.replaceChildren(empty);};
  let searchSequence=0;
  const showDiscover=async()=>{
    const mine=++searchSequence;results.replaceChildren();
    const loading=document.createElement("div");loading.className="explore-loading";results.append(loading);
    try{
      const r=await fetch("/api/explore",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Explore couldn't load.");
      if(stale()||mine!==searchSequence)return;
      if(!Array.isArray(d.posts)||!d.posts.length){note("Nothing to explore yet. Recent posts and Sparks from the Pixora community will appear here.");return;}
      results.replaceChildren(window.PixoraReels.makeGrid(d.posts,{fetchMore:async lastId=>{const more=await fetch("/api/explore?before="+encodeURIComponent(lastId),{credentials:"same-origin",cache:"no-store"}),data=await more.json();return more.ok?data.posts:[];}}));
    }catch(e){if(stale()||mine!==searchSequence)return;note(e.message);}
  };
  const runSearch=async q=>{
    const mine=++searchSequence;results.replaceChildren();
    const loading=document.createElement("div");loading.className="explore-loading";results.append(loading);
    try{
      const r=await fetch("/api/search?q="+encodeURIComponent(q),{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
      const d=await r.json();if(!r.ok)throw new Error(d.error||"Search failed.");
      if(stale()||mine!==searchSequence)return;
      if(!d.users.length&&!d.posts.length){note("No results for \u201c"+q+"\u201d.");return;}
      results.replaceChildren();
      if(d.users.length){const h=document.createElement("h3");h.className="explore-heading";h.textContent="Accounts";const list=document.createElement("div");list.className="account-user-list";d.users.forEach(person=>list.append(userRow(person)));results.append(h,list);}
      if(d.posts.length){const h=document.createElement("h3");h.className="explore-heading";h.textContent="Posts";results.append(h,window.PixoraReels.makeGrid(d.posts));}
    }catch(e){if(stale()||mine!==searchSequence)return;note(e.message);}
  };
  let timer=null;
  input.addEventListener("input",()=>{
    clear.classList.toggle("hidden",!input.value);clearTimeout(timer);
    const q=input.value.trim();
    timer=setTimeout(()=>{if(q.length>=2)runSearch(q);else if(!q)showDiscover();},320);
  });
  form.addEventListener("submit",event=>{event.preventDefault();clearTimeout(timer);const q=input.value.trim();if(q.length>=2)runSearch(q);else if(!q)showDiscover();input.blur();});
  clear.addEventListener("click",()=>{input.value="";clear.classList.add("hidden");showDiscover();input.focus();});
  if(pendingExploreQuery){input.value=pendingExploreQuery;pendingExploreQuery="";clear.classList.remove("hidden");runSearch(input.value.trim());}
  else showDiscover();
}
function inboxTabs(active){
  const wrap=document.createElement("div");wrap.className="inbox-tabs";
  [["messages","Messages"],["notifications","Activity"]].forEach(([view,label])=>{
    const button=document.createElement("button");button.type="button";button.textContent=label;if(view===active)button.className="active";
    if(view==="notifications"&&inboxState.other>0){const dot=document.createElement("i");dot.className="tab-dot";button.append(dot);}
    button.addEventListener("click",()=>{if(view!==active)setView(view);});wrap.append(button);
  });
  return wrap;
}
function shortTime(value){
  const date=new Date(value),diff=(Date.now()-date.getTime())/1000;
  if(diff<60)return "now";if(diff<3600)return Math.floor(diff/60)+"m";if(diff<86400)return Math.floor(diff/3600)+"h";if(diff<604800)return Math.floor(diff/86400)+"d";
  return date.toLocaleDateString([], {month:"short",day:"numeric"});
}
async function loadConversations(openId=null){
 const column=document.getElementById("feedColumn");column.classList.remove("sparks-mode","tt-reel-col");column.replaceChildren();
 stopMessagePolling();document.body.classList.remove("tt-thread-open");
 column.append(inboxTabs("messages"));
 const shell=document.createElement("section");shell.className="messages-shell";const sidebar=document.createElement("div");sidebar.className="messages-list";const heading=document.createElement("h2");heading.textContent="Your messages";sidebar.append(heading);
 const start=document.createElement("form");start.className="message-start";const user=document.createElement("input");user.placeholder="Start chat with @username";user.setAttribute("aria-label","Pixora username");user.autocapitalize="off";user.autocomplete="off";user.spellcheck=false;const go=document.createElement("button");go.textContent="Start";start.append(user,go);sidebar.append(start);
 const thread=document.createElement("section");thread.className="message-thread";const hint=document.createElement("div");hint.className="message-empty";hint.textContent="Choose a conversation or start a new one.";thread.append(hint);shell.append(sidebar,thread);column.append(shell);
 start.addEventListener("submit",async e=>{e.preventDefault();if(!user.value.trim())return;go.disabled=true;try{const r=await fetch("/api/conversations",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:user.value.trim()})}),d=await r.json();if(!r.ok)throw new Error(d.error);await loadConversations(d.conversationId);}catch(err){showToast(err.message);}finally{go.disabled=false;}});
 try{
  const r=await fetch("/api/conversations",{credentials:"same-origin",cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error||"Messages couldn't load.");
  if(activeView!=="messages")return;
  if(!d.conversations.length){const p=document.createElement("p");p.className="message-muted message-none";p.textContent="No conversations yet. Start one above, or tap Message on someone's profile.";sidebar.append(p);}
  d.conversations.forEach(c=>{
   const b=document.createElement("button");b.type="button";b.className="conversation-row";
   const copy=document.createElement("span");copy.className="conversation-copy";
   const strong=document.createElement("strong");strong.textContent=c.displayName||c.username;
   const small=document.createElement("small");small.textContent=c.lastMessage||"Start the conversation";
   copy.append(strong,small);
   const meta=document.createElement("span");meta.className="conversation-meta";
   if(c.lastAt){const time=document.createElement("em");time.textContent=shortTime(c.lastAt);meta.append(time);}
   if(c.unreadCount){const badge=document.createElement("i");badge.textContent=c.unreadCount;meta.append(badge);b.classList.add("unread");}
   b.append(makeAvatarBubble(c.displayName,c.username,null),copy,meta);
   b.addEventListener("click",()=>openConversation(c.id,thread,c));sidebar.append(b);
  });
  if(openId)openConversation(openId,thread,d.conversations.find(c=>String(c.id)===String(openId))||null);
 }catch(e){const p=document.createElement("p");p.className="message-muted";p.textContent=e.message;sidebar.append(p);}
}
async function openConversation(id,thread,person){
 activeConversationId=id;stopMessagePolling();thread.replaceChildren();
 const shell=thread.closest(".messages-shell");if(shell)shell.classList.add("thread-open");document.body.classList.add("tt-thread-open");
 const top=document.createElement("div");top.className="thread-top";
 const back=document.createElement("button");back.type="button";back.className="thread-back";back.setAttribute("aria-label","Back to messages");back.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
 back.addEventListener("click",()=>{if(activeView==="messages")loadConversations();});
 const who=document.createElement("button");who.type="button";who.className="thread-who";
 const label=document.createElement("strong");label.textContent=person?(person.displayName||person.username):"Conversation";
 who.append(makeAvatarBubble(person&&person.displayName,person&&person.username,null),label);
 if(person&&person.username)who.addEventListener("click",()=>openUserProfile(person.username));
 top.append(back,who);
 const list=document.createElement("div");list.className="message-history";
 const form=document.createElement("form");form.className="message-compose";
 const input=document.createElement("input");input.placeholder="Message…";input.maxLength=2000;input.setAttribute("aria-label","Message");input.autocomplete="off";input.enterKeyHint="send";
 const send=document.createElement("button");send.textContent="Send";form.append(input,send);
 thread.append(top,list,form);
 let signature="";
 async function refresh(force){
  const r=await fetch("/api/conversations/"+id+"/messages",{credentials:"same-origin",cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error);
  const last=d.messages[d.messages.length-1],next=d.messages.length+":"+(last?last.id:"");
  if(!force&&next===signature)return;signature=next;
  const atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<80;
  list.replaceChildren();
  if(!d.messages.length){const empty=document.createElement("div");empty.className="message-empty";empty.textContent="Say hi \u{1F44B}";list.append(empty);}
  d.messages.forEach(m=>{const bubble=document.createElement("p");bubble.className="message-bubble"+(m.senderId===String(signedInUser?.id)?" mine":"");bubble.textContent=m.body;const meta=document.createElement("small");meta.textContent=new Date(m.createdAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});bubble.append(meta);list.append(bubble);});
  if(force||atBottom)list.scrollTop=list.scrollHeight;
 }
 try{await refresh(true);}catch(e){showToast(e.message);}
 messagePollTimer=setInterval(()=>{if(document.hidden||activeView!=="messages")return;refresh(false).catch(()=>{});},5000);
 form.addEventListener("submit",async e=>{e.preventDefault();const body=input.value.trim();if(!body)return;send.disabled=true;try{const r=await fetch("/api/conversations/"+id+"/messages",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({body})}),d=await r.json();if(!r.ok)throw new Error(d.error);input.value="";await refresh(true);input.focus();}catch(err){showToast(err.message);}finally{send.disabled=false;}});
}
async function loadNotifications(){
 const column=document.getElementById("feedColumn");column.classList.remove("sparks-mode","tt-reel-col");column.replaceChildren();
 column.append(inboxTabs("notifications"));
 const list=document.createElement("section");list.className="notifications-list";column.append(list);
 const line=n=>n.kind==="like"?"liked your post":n.kind==="comment"?"commented: "+n.body:n.kind==="follow"?"started following you":n.kind==="message"?"sent you a message: "+n.body:n.body;
 try{
  const r=await fetch("/api/notifications",{credentials:"same-origin",cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error);
  if(activeView!=="notifications")return;
  if(!d.notifications.length){const empty=document.createElement("div");empty.className="empty-feed";empty.textContent="You're all caught up. Likes, comments, follows and messages will show up here.";list.append(empty);}
  d.notifications.forEach(n=>{
   const item=document.createElement("button");item.type="button";item.className="notification-item"+(n.read?"":" unread");
   const copy=document.createElement("span");copy.className="notification-copy";
   const text=document.createElement("span");text.className="notification-text";const who=document.createElement("b");who.textContent="@"+(n.username||"someone");text.append(who,document.createTextNode(" "+line(n)));
   const time=document.createElement("small");time.textContent=shortTime(n.createdAt);copy.append(text,time);
   item.append(makeAvatarBubble(n.displayName,n.username,null),copy);
   item.addEventListener("click",()=>{
    if((n.kind==="like"||n.kind==="comment")&&n.entityId)window.PixoraReels?.openPostById(n.entityId);
    else if(n.kind==="follow"&&n.username)openUserProfile(n.username);
    else if(n.kind==="message"&&n.entityId)setView("messages",String(n.entityId));
   });
   list.append(item);
  });
  await fetch("/api/notifications/read",{method:"POST",credentials:"same-origin"});
  inboxState={count:0,other:0};window.PixoraReels?.refreshInboxBadge?.();
 }catch(e){const p=document.createElement("p");p.textContent=e.message;list.append(p);}
}

async function loadPosts(type){
  stopSparksPlayback();
  const column=document.getElementById("feedColumn"),requestId=++feedRequestSequence;
  const requestedView=type==="spark"?"sparks":type==="saved"?"saved":type==="following"?"following":"home";
  column.classList.toggle("sparks-mode",type==="spark");
  try{
    const feedUrl=type==="spark"?"/api/posts?type=spark&limit=30":"/api/posts?type="+encodeURIComponent(type||"all");
    const response=await fetch(feedUrl,{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
    if(!response.ok)throw new Error(response.status===401?"Sign in to view Pixora posts.":"Posts couldn't be loaded.");
    const data=await response.json();if(requestId!==feedRequestSequence||activeView!==requestedView)return;column.replaceChildren();
    const visiblePosts=type==="spark"?(data.posts||[]).filter(post=>post.resourceType==="video"):(data.posts||[]);
    if(visiblePosts.length===0){
      const empty=document.createElement("div");empty.className="empty-feed";
      const mark=document.createElement("span");mark.className="empty-feed-mark";mark.textContent="✦";
      const title=document.createElement("h2");title.textContent=type==="spark"?"No Sparks yet":type==="saved"?"Nothing saved yet":type==="following"?"Your Following feed is empty":"Your feed starts here";
      const copy=document.createElement("p");copy.textContent=type==="spark"?"Publish a video as a Spark and it will show up here.":type==="saved"?"Tap Save on a post or Spark to keep it here.":type==="following"?"Follow people from your profile to see their posts and Sparks here.":"Be the first to share a moment on Pixora.";
      empty.append(mark,title,copy);column.append(empty);return;
    }
    const cards=visiblePosts.map(post=>createPostCard(post));
    cards.forEach(card=>column.append(card));
    if(type==="spark"){
      let savedPostId=null;try{savedPostId=localStorage.getItem(sparksStorageKey());}catch{}
      const savedCard=cards.find(card=>card.dataset.postId===savedPostId);
      if(savedCard){const cardTop=savedCard.getBoundingClientRect().top,columnTop=column.getBoundingClientRect().top;column.scrollTop+=cardTop-columnTop;}
      startSparksPlayback(cards,column);
    }
  }catch(error){
    if(requestId!==feedRequestSequence||activeView!==requestedView)return;
    console.error("Pixora feed failed:",error);
    const empty=document.createElement("div");empty.className="empty-feed";
    const title=document.createElement("h2");title.textContent="Could not load Pixora";
    const copy=document.createElement("p");copy.textContent="Refresh the page and try again.";
    empty.append(title,copy);column.replaceChildren(empty);
  }
}

fetch("/api/health",{cache:"no-store"}).then(response=>response.json()).then(health=>{
  document.documentElement.dataset.database=health.database==="connected"?"connected":"disconnected";
}).catch(()=>{document.documentElement.dataset.database="disconnected";});
const touchLayoutQuery=window.matchMedia("(max-width: 1100px), (pointer: coarse)");
(touchLayoutQuery.addEventListener?touchLayoutQuery.addEventListener.bind(touchLayoutQuery,"change"):touchLayoutQuery.addListener.bind(touchLayoutQuery))(()=>{
  document.documentElement.classList.toggle("tt",touchLayoutQuery.matches);
  setView(activeView);
});
const topSearchInput=document.getElementById("searchInput");
topSearchInput?.addEventListener("keydown",event=>{
  if(event.key!=="Enter")return;
  const q=topSearchInput.value.trim();if(!q)return;
  pendingExploreQuery=q;topSearchInput.value="";topSearchInput.blur();setView("explore");
});
loadAccount().finally(()=>{
  setView("home");
  window.PixoraReels?.afterAccountReady?.();
});
