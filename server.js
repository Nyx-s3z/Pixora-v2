const express=require("express");
const path=require("path");
const crypto=require("crypto");
const fs=require("fs/promises");
const sharp=require("sharp");
const session=require("express-session");
const {Pool}=require("pg");
const PgSession=require("connect-pg-simple")(session);

const app=express();
const PORT=Number(process.env.PORT)||3000;
const EMNITY_BASE_URL=(process.env.EMNITY_BASE_URL||"https://emnity-social-production.up.railway.app").replace(/\/$/,"");
const PIXORA_URL=(process.env.PIXORA_URL||"").replace(/\/$/,"");
const SSO_SECRET=process.env.PIXORA_SSO_SECRET||"";
if(!process.env.DATABASE_URL||!process.env.SESSION_SECRET||process.env.SESSION_SECRET.length<32||SSO_SECRET.length<32||!PIXORA_URL){
 console.error("Pixora requires DATABASE_URL, SESSION_SECRET (32+ chars), PIXORA_SSO_SECRET (32+ chars), and PIXORA_URL.");
 process.exit(1);
}
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5,connectionTimeoutMillis:5000,idleTimeoutMillis:30000});
app.set("trust proxy",1);
app.disable("x-powered-by");
app.use(express.json({limit:"1mb"}));
app.use(session({
 store:new PgSession({pool,schemaName:"pixora",tableName:"pixora_sessions",createTableIfMissing:true}),
 name:"pixora.sid",secret:process.env.SESSION_SECRET,resave:false,saveUninitialized:false,rolling:true,
 cookie:{httpOnly:true,secure:"auto",sameSite:"lax",maxAge:7*24*60*60*1000,path:"/"}
}));
app.use("/api",(_req,res,next)=>{res.set("Cache-Control","no-store");next();});


// Shared post projection: $1 must be the viewer's user id.
const POST_COLUMNS="p.id,p.author_id,p.username,p.display_name,a.avatar_url AS author_avatar_url,p.content_type,p.resource_type,p.secure_url,p.caption,p.overlay_text,p.created_at,(SELECT COUNT(*)::int FROM pixora.post_likes l WHERE l.post_id=p.id) AS like_count,EXISTS(SELECT 1 FROM pixora.post_likes l WHERE l.post_id=p.id AND l.user_id=$1) AS liked,(SELECT COUNT(*)::int FROM pixora.post_comments c WHERE c.post_id=p.id) AS comment_count,EXISTS(SELECT 1 FROM pixora.post_saves s WHERE s.post_id=p.id AND s.user_id=$1) AS saved,(SELECT COUNT(*)::int FROM pixora.post_shares sh WHERE sh.post_id=p.id) AS share_count,(SELECT COUNT(*)::int FROM pixora.post_saves sv WHERE sv.post_id=p.id) AS save_count,EXISTS(SELECT 1 FROM pixora.follows f WHERE f.follower_id=$1 AND f.following_id=p.author_id) AS following";
function mapPost(row,viewerId){
 return {id:String(row.id),username:row.username,displayName:row.display_name,avatarUrl:row.author_avatar_url,contentType:row.content_type,resourceType:row.resource_type,secureUrl:row.secure_url,caption:row.caption,overlayText:row.overlay_text,createdAt:row.created_at,isOwner:String(row.author_id)===String(viewerId),likeCount:row.like_count,liked:row.liked,commentCount:row.comment_count,saved:row.saved,shareCount:row.share_count,saveCount:row.save_count,following:row.following};
}
// Fire-and-forget activity notification. Likes and follows are de-duplicated; comments are not.
async function notify(recipientId,actorId,kind,entityId,body,dedupe){
 recipientId=String(recipientId||"");actorId=String(actorId||"");
 if(!recipientId||recipientId===actorId)return;
 try{
  await pool.query("INSERT INTO pixora.notifications(recipient_id,actor_id,kind,entity_id,body) SELECT $1::text,$2::text,$3::text,$4::text,$5::text WHERE NOT ($6::boolean AND EXISTS(SELECT 1 FROM pixora.notifications n WHERE n.recipient_id=$1::text AND n.actor_id=$2::text AND n.kind=$3::text AND n.entity_id IS NOT DISTINCT FROM $4::text))",[recipientId,actorId,kind,entityId==null?null:String(entityId),String(body||"").slice(0,180),!!dedupe]);
 }catch(error){console.error("Pixora notify failed:",error.message);}
}

function requireLogin(req,res,next){if(!req.session.user)return res.redirect(303,"/login");next();}
async function syncAccount(user){
 await pool.query("INSERT INTO pixora.accounts(user_id,username,display_name,site_role,avatar_url,avatar_source) VALUES($1,$2,$3,$4,$5,'emnity') ON CONFLICT(user_id) DO UPDATE SET username=EXCLUDED.username,display_name=EXCLUDED.display_name,site_role=EXCLUDED.site_role,avatar_url=CASE WHEN pixora.accounts.avatar_source='emnity' OR pixora.accounts.avatar_url IS NULL THEN COALESCE(EXCLUDED.avatar_url,pixora.accounts.avatar_url) ELSE pixora.accounts.avatar_url END,updated_at=NOW()",[String(user.id),String(user.username),String(user.displayName||user.username),String(user.siteRole||""),typeof user.avatarData==="string"?user.avatarData:null]);
}
async function syncEmnityFriends(userId){
 const friends=await pool.query("SELECT u.id::text AS user_id,u.username,u.display_name,u.site_role,COALESCE(to_jsonb(u)->>'avatar_url',to_jsonb(u)->>'avatar_data',to_jsonb(u)->>'avatar',to_jsonb(u)->>'profile_picture_url',to_jsonb(u)->>'profile_picture') AS avatar_url FROM public.friend_requests fr JOIN public.users u ON u.id=CASE WHEN fr.requester_id=$1 THEN fr.recipient_id ELSE fr.requester_id END WHERE (fr.requester_id=$1 OR fr.recipient_id=$1) AND fr.status='accepted'",[userId]);
 const ids=friends.rows.map(row=>String(row.user_id));
 if(ids.length){
  await pool.query("INSERT INTO pixora.accounts(user_id,username,display_name,site_role,avatar_url,avatar_source) SELECT x.user_id,x.username,x.display_name,COALESCE(x.site_role,''),x.avatar_url,'emnity' FROM unnest($1::text[],$2::text[],$3::text[],$4::text[],$5::text[]) AS x(user_id,username,display_name,site_role,avatar_url) ON CONFLICT(user_id) DO UPDATE SET username=EXCLUDED.username,display_name=EXCLUDED.display_name,site_role=EXCLUDED.site_role,avatar_url=CASE WHEN pixora.accounts.avatar_source='emnity' OR pixora.accounts.avatar_url IS NULL THEN COALESCE(EXCLUDED.avatar_url,pixora.accounts.avatar_url) ELSE pixora.accounts.avatar_url END,updated_at=NOW()",[ids,friends.rows.map(row=>row.username),friends.rows.map(row=>row.display_name||row.username),friends.rows.map(row=>row.site_role||""),friends.rows.map(row=>typeof row.avatar_url==="string"?row.avatar_url:null)]);
 }
 await pool.query("UPDATE pixora.follows SET emnity_synced=FALSE WHERE emnity_synced=TRUE AND ((follower_id=$1 AND following_id<>ALL($2::text[])) OR (following_id=$1 AND follower_id<>ALL($2::text[])))",[userId,ids]);
 await pool.query("DELETE FROM pixora.follows WHERE emnity_synced=FALSE AND manual_follow=FALSE AND (follower_id=$1 OR following_id=$1)",[userId]);
 if(ids.length){
  await pool.query("INSERT INTO pixora.follows(follower_id,following_id,emnity_synced,manual_follow) SELECT $1,friend_id,TRUE,FALSE FROM unnest($2::text[]) AS friend_id ON CONFLICT(follower_id,following_id) DO UPDATE SET emnity_synced=TRUE",[userId,ids]);
  await pool.query("INSERT INTO pixora.follows(follower_id,following_id,emnity_synced,manual_follow) SELECT friend_id,$1,TRUE,FALSE FROM unnest($2::text[]) AS friend_id ON CONFLICT(follower_id,following_id) DO UPDATE SET emnity_synced=TRUE",[userId,ids]);
 }
}
function requireApiLogin(req,res,next){
 if(!req.session.user)return res.status(401).json({error:"Sign in to use Pixora."});
 const userId=String(req.session.user.id);
 const accountSync=(!req.session.accountSyncedAt||Date.now()-req.session.accountSyncedAt>60000)?syncAccount(req.session.user).then(()=>{req.session.accountSyncedAt=Date.now();}):Promise.resolve();
 accountSync.then(async()=>{
  if(!req.session.emnityFriendsSyncedAt||Date.now()-req.session.emnityFriendsSyncedAt>60000){
   await syncEmnityFriends(userId);
   req.session.emnityFriendsSyncedAt=Date.now();
  }
  next();
 }).catch(error=>{console.error("Pixora account/friend sync failed:",error.message);res.status(500).json({error:"Could not load your Pixora account and friends."});});
}
app.get("/login",(_req,res)=>res.sendFile(path.join(__dirname,"public","login.html")));
app.get("/auth/start",(req,res)=>{
 const state=crypto.randomBytes(24).toString("hex");
 req.session.oauthState=state;
 req.session.save(error=>{
  if(error)return res.status(500).send("Could not start sign-in. Please refresh and try again.");
  const target=new URL(EMNITY_BASE_URL+"/api/pixora/authorize");
  target.searchParams.set("redirect_uri",PIXORA_URL+"/auth/callback");
  target.searchParams.set("state",state);
  res.redirect(303,target.toString());
 });
});
app.get("/auth/callback",async(req,res)=>{
 const code=String(req.query.code||""),state=String(req.query.state||"");
 if(!req.session.oauthState||state!==req.session.oauthState||!/^[a-f0-9]{64}$/.test(code)){
  req.session.destroy(()=>res.redirect(303,"/login?error=state"));
  return;
 }
 delete req.session.oauthState;
 try{
  const response=await fetch(EMNITY_BASE_URL+"/api/pixora/token",{
   method:"POST",headers:{"content-type":"application/json","x-pixora-sso-secret":SSO_SECRET},
   body:JSON.stringify({code})
  });
  const data=await response.json();
  if(!response.ok||!data.user)throw new Error(data.error||"Sign-in could not be completed.");
  req.session.regenerate(error=>{
   if(error)return res.status(500).send("Sign-in succeeded, but Pixora could not start your session.");
   req.session.user=data.user;
   req.session.save(saveError=>saveError?res.status(500).send("Could not save your Pixora session."):res.redirect(303,"/"));
  });
 }catch(error){
  console.error("Pixora sign-in callback failed:",error.message);
  res.redirect(303,"/login?error=exchange");
 }
});
app.post("/api/logout",(req,res)=>{
 req.session.destroy(error=>{
  if(error)return res.status(500).json({error:"Could not sign out."});
  res.clearCookie("pixora.sid",{httpOnly:true,secure:"auto",sameSite:"lax",path:"/"});
  res.json({ok:true});
 });
});
app.get("/api/me",requireLogin,(req,res)=>res.json({user:req.session.user}));
app.get("/api/account",requireApiLogin,async(req,res)=>{
 const userId=String(req.session.user.id);
 try{
  const profile=await pool.query("SELECT user_id,username,display_name,site_role,avatar_url,avatar_source FROM pixora.accounts WHERE user_id=$1",[userId]);
  const counts=await pool.query("SELECT (SELECT COUNT(*)::int FROM pixora.follows WHERE following_id=$1) AS followers,(SELECT COUNT(*)::int FROM pixora.follows WHERE follower_id=$1) AS following,(SELECT COUNT(*)::int FROM pixora.posts WHERE author_id=$1) AS posts",[userId]);
  const followers=await pool.query("SELECT a.user_id,a.username,a.display_name,a.avatar_url,EXISTS(SELECT 1 FROM pixora.follows f2 WHERE f2.follower_id=$1 AND f2.following_id=a.user_id) AS following FROM pixora.follows f JOIN pixora.accounts a ON a.user_id=f.follower_id WHERE f.following_id=$1 ORDER BY f.created_at DESC LIMIT 100",[userId]);
  const following=await pool.query("SELECT a.user_id,a.username,a.display_name,a.avatar_url,TRUE AS following FROM pixora.follows f JOIN pixora.accounts a ON a.user_id=f.following_id WHERE f.follower_id=$1 ORDER BY f.created_at DESC LIMIT 100",[userId]);
  const clean=rows=>rows.map(row=>({username:row.username,displayName:row.display_name,avatarUrl:row.avatar_url,following:row.following}));
  res.json({user:{username:profile.rows[0].username,displayName:profile.rows[0].display_name,siteRole:profile.rows[0].site_role,avatarUrl:profile.rows[0].avatar_url||req.session.user.avatarData||null,avatarSource:profile.rows[0].avatar_source||"emnity",emnityAvatarUrl:req.session.user.avatarData||null},stats:counts.rows[0],followers:clean(followers.rows),following:clean(following.rows)});
 }catch(error){console.error("Pixora account profile failed:",error.message);res.status(500).json({error:"Could not load your account."});}
});

app.get("/api/conversations",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id);
 try{const q=await pool.query("SELECT c.id,other.username,other.display_name,m.body AS last_message,m.created_at AS last_at,(SELECT COUNT(*)::int FROM pixora.messages unread WHERE unread.conversation_id=c.id AND unread.sender_id<>$1 AND unread.read_at IS NULL) AS unread_count FROM pixora.conversations c JOIN pixora.accounts other ON other.user_id=CASE WHEN c.member_one=$1 THEN c.member_two ELSE c.member_one END LEFT JOIN LATERAL(SELECT body,created_at FROM pixora.messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1)m ON TRUE WHERE c.member_one=$1 OR c.member_two=$1 ORDER BY COALESCE(m.created_at,c.created_at) DESC",[uid]);res.json({conversations:q.rows.map(x=>({id:String(x.id),username:x.username,displayName:x.display_name,lastMessage:x.last_message||"",lastAt:x.last_at,unreadCount:x.unread_count}))});}
 catch(e){console.error("Pixora conversations failed:",e.message);res.status(500).json({error:"Could not load messages."});}
});
app.post("/api/conversations",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id),username=String(req.body.username||"").trim().replace(/^@/,"").slice(0,20);
 if(!/^[A-Za-z0-9_-]{3,20}$/.test(username))return res.status(400).json({error:"Enter a valid Pixora username."});
 try{const target=await pool.query("SELECT user_id FROM pixora.accounts WHERE LOWER(username)=LOWER($1)",[username]);if(!target.rowCount)return res.status(404).json({error:"That person hasn't joined Pixora yet."});const other=String(target.rows[0].user_id);if(other===uid)return res.status(400).json({error:"You can't message yourself."});const [a,b]=[uid,other].sort();const q=await pool.query("INSERT INTO pixora.conversations(member_one,member_two) VALUES($1,$2) ON CONFLICT(member_one,member_two) DO UPDATE SET member_one=EXCLUDED.member_one RETURNING id",[a,b]);res.json({conversationId:String(q.rows[0].id)});}
 catch(e){console.error("Pixora conversation create failed:",e.message);res.status(500).json({error:"Could not start this conversation."});}
});
app.get("/api/conversations/:id/messages",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id),id=String(req.params.id);if(!/^\d+$/.test(id))return res.status(400).json({error:"Invalid conversation."});
 try{const access=await pool.query("SELECT 1 FROM pixora.conversations WHERE id=$1 AND (member_one=$2 OR member_two=$2)",[id,uid]);if(!access.rowCount)return res.status(404).json({error:"Conversation not found."});await pool.query("UPDATE pixora.messages SET read_at=NOW() WHERE conversation_id=$1 AND sender_id<>$2 AND read_at IS NULL",[id,uid]);const q=await pool.query("SELECT m.id,m.sender_id,m.body,m.created_at,a.username FROM pixora.messages m JOIN pixora.accounts a ON a.user_id=m.sender_id WHERE m.conversation_id=$1 ORDER BY m.id ASC LIMIT 200",[id]);res.json({messages:q.rows.map(m=>({id:String(m.id),senderId:m.sender_id,username:m.username,body:m.body,createdAt:m.created_at}))});}
 catch(e){console.error("Pixora messages load failed:",e.message);res.status(500).json({error:"Could not load this conversation."});}
});
app.post("/api/conversations/:id/messages",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id),id=String(req.params.id),body=String(req.body.body||"").trim().slice(0,2000);if(!/^\d+$/.test(id)||!body)return res.status(400).json({error:"Write a message first."});
 try{const access=await pool.query("SELECT CASE WHEN member_one=$2 THEN member_two ELSE member_one END AS recipient FROM pixora.conversations WHERE id=$1 AND (member_one=$2 OR member_two=$2)",[id,uid]);if(!access.rowCount)return res.status(404).json({error:"Conversation not found."});const recipient=String(access.rows[0].recipient);const q=await pool.query("INSERT INTO pixora.messages(conversation_id,sender_id,body) VALUES($1,$2,$3) RETURNING id,created_at",[id,uid,body]);await pool.query("INSERT INTO pixora.notifications(recipient_id,actor_id,kind,entity_id,body) VALUES($1,$2,'message',$3,$4)",[recipient,uid,id,body.slice(0,180)]);res.json({message:{id:String(q.rows[0].id),senderId:uid,body,createdAt:q.rows[0].created_at}});}
 catch(e){console.error("Pixora message send failed:",e.message);res.status(500).json({error:"Could not send this message."});}
});
app.get("/api/notifications",requireApiLogin,async(req,res)=>{
 try{const q=await pool.query("SELECT n.id,n.kind,n.entity_id,n.body,n.created_at,n.read_at,a.username,a.display_name FROM pixora.notifications n LEFT JOIN pixora.accounts a ON a.user_id=n.actor_id WHERE n.recipient_id=$1 ORDER BY n.id DESC LIMIT 100",[String(req.session.user.id)]);res.json({notifications:q.rows.map(n=>({id:String(n.id),kind:n.kind,entityId:n.entity_id,body:n.body,createdAt:n.created_at,read:!!n.read_at,username:n.username,displayName:n.display_name}))});}
 catch(e){console.error("Pixora notifications failed:",e.message);res.status(500).json({error:"Could not load notifications."});}
});
app.get("/api/notifications/unread-count",requireApiLogin,async(req,res)=>{
 try{const q=await pool.query("SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE kind<>'message')::int AS other FROM pixora.notifications WHERE recipient_id=$1 AND read_at IS NULL",[String(req.session.user.id)]);res.json({count:q.rows[0].total,other:q.rows[0].other});}
 catch(e){res.status(500).json({error:"Could not load unread count."});}
});
app.post("/api/notifications/read",requireApiLogin,async(req,res)=>{
 try{await pool.query("UPDATE pixora.notifications SET read_at=NOW() WHERE recipient_id=$1 AND read_at IS NULL",[String(req.session.user.id)]);res.json({ok:true});}catch(e){res.status(500).json({error:"Could not mark notifications as read."});}
});
app.get("/api/explore",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id),before=req.query.before&&/^\d+$/.test(String(req.query.before))?String(req.query.before):null;
 try{const values=[uid];let where="WHERE p.content_type IN ('post','spark')";if(before){values.push(before);where+=" AND p.id<$2";}
  const q=await pool.query("SELECT "+POST_COLUMNS+" FROM pixora.posts p LEFT JOIN pixora.accounts a ON a.user_id=p.author_id "+where+" ORDER BY p.id DESC LIMIT 60",values);
  res.json({posts:q.rows.map(row=>mapPost(row,uid))});}
 catch(e){console.error("Pixora Explore failed:",e.message);res.status(500).json({error:"Could not load Explore."});}
});
app.get("/api/search",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id),term=String(req.query.q||"").trim().slice(0,40).replace(/[\\%_]/g,m=>"\\"+m);
 if(term.length<2)return res.json({users:[],posts:[]});
 try{
  const [users,posts]=await Promise.all([
   pool.query("SELECT a.username,a.display_name,a.avatar_url,EXISTS(SELECT 1 FROM pixora.follows f WHERE f.follower_id=$1 AND f.following_id=a.user_id) AS following FROM pixora.accounts a WHERE a.user_id<>$1 AND (a.username ILIKE $2 OR a.display_name ILIKE $2) ORDER BY a.username LIMIT 12",[uid,"%"+term+"%"]),
   pool.query("SELECT "+POST_COLUMNS+" FROM pixora.posts p LEFT JOIN pixora.accounts a ON a.user_id=p.author_id WHERE p.content_type IN ('post','spark') AND (p.caption ILIKE $2 OR p.overlay_text ILIKE $2) ORDER BY p.id DESC LIMIT 30",[uid,"%"+term+"%"])
  ]);
  res.json({users:users.rows.map(row=>({username:row.username,displayName:row.display_name,avatarUrl:row.avatar_url,following:row.following})),posts:posts.rows.map(row=>mapPost(row,uid))});
 }catch(e){console.error("Pixora search failed:",e.message);res.status(500).json({error:"Search failed."});}
});

app.get("/api/users",requireApiLogin,async(req,res)=>{
 const search=String(req.query.search||"").trim().slice(0,40);
 if(search.length<1)return res.json({users:[]});
 try{
  const result=await pool.query("SELECT a.username,a.display_name,a.avatar_url,EXISTS(SELECT 1 FROM pixora.follows f WHERE f.follower_id=$1 AND f.following_id=a.user_id) AS following FROM pixora.accounts a WHERE a.user_id<>$1 AND (a.username ILIKE $2 OR a.display_name ILIKE $2) ORDER BY a.username LIMIT 20",[String(req.session.user.id),"%"+search+"%"]);
  res.json({users:result.rows.map(row=>({username:row.username,displayName:row.display_name,avatarUrl:row.avatar_url,following:row.following}))});
 }catch(error){console.error("Pixora account search failed:",error.message);res.status(500).json({error:"Could not search Pixora accounts."});}
});
app.get("/api/users/:username",requireApiLogin,async(req,res)=>{
 const username=String(req.params.username||"").trim().slice(0,20),viewerId=String(req.session.user.id);
 if(!/^[A-Za-z0-9_-]{3,20}$/.test(username))return res.status(400).json({error:"Invalid username."});
 try{
  const found=await pool.query("SELECT user_id,username,display_name,avatar_url FROM pixora.accounts WHERE LOWER(username)=LOWER($1)",[username]);
  if(!found.rowCount)return res.status(404).json({error:"That Pixora profile wasn't found."});
  const account=found.rows[0],targetId=String(account.user_id);
  const [counts,posts,follow]=await Promise.all([
   pool.query("SELECT (SELECT COUNT(*)::int FROM pixora.posts WHERE author_id=$1) AS posts,(SELECT COUNT(*)::int FROM pixora.follows WHERE following_id=$1) AS followers,(SELECT COUNT(*)::int FROM pixora.follows WHERE follower_id=$1) AS following",[targetId]),
   pool.query("SELECT p.id,p.author_id,p.username,p.display_name,a.avatar_url AS author_avatar_url,p.content_type,p.resource_type,p.secure_url,p.caption,p.overlay_text,p.created_at,(SELECT COUNT(*)::int FROM pixora.post_likes l WHERE l.post_id=p.id) AS like_count,(SELECT COUNT(*)::int FROM pixora.post_comments c WHERE c.post_id=p.id) AS comment_count,(SELECT COUNT(*)::int FROM pixora.post_shares s WHERE s.post_id=p.id) AS share_count,(SELECT COUNT(*)::int FROM pixora.post_saves sv WHERE sv.post_id=p.id) AS save_count,EXISTS(SELECT 1 FROM pixora.post_likes l WHERE l.post_id=p.id AND l.user_id=$2) AS liked,EXISTS(SELECT 1 FROM pixora.post_saves sv WHERE sv.post_id=p.id AND sv.user_id=$2) AS saved FROM pixora.posts p LEFT JOIN pixora.accounts a ON a.user_id=p.author_id WHERE p.author_id=$1 ORDER BY p.id DESC LIMIT 60",[targetId,viewerId]),
   pool.query("SELECT EXISTS(SELECT 1 FROM pixora.follows WHERE follower_id=$1 AND following_id=$2) AS following",[viewerId,targetId])
  ]);
  res.json({user:{username:account.username,displayName:account.display_name,avatarUrl:account.avatar_url},isSelf:targetId===viewerId,following:!!follow.rows[0].following,counts:counts.rows[0],posts:posts.rows.map(p=>({id:String(p.id),username:p.username,displayName:p.display_name,avatarUrl:p.author_avatar_url,following:!!follow.rows[0].following,contentType:p.content_type,resourceType:p.resource_type,secureUrl:p.secure_url,caption:p.caption,overlayText:p.overlay_text,createdAt:p.created_at,likeCount:p.like_count,commentCount:p.comment_count,shareCount:p.share_count,saveCount:p.save_count,liked:p.liked,saved:p.saved,isOwner:String(p.author_id)===viewerId}))});
 }catch(error){console.error("Pixora public profile failed:",error.message);res.status(500).json({error:"Could not load that Pixora profile."});}
});
app.post("/api/users/:username/follow",requireApiLogin,async(req,res)=>{
 const username=String(req.params.username||"").trim().slice(0,20),userId=String(req.session.user.id);
 if(!/^[A-Za-z0-9_-]{3,20}$/.test(username))return res.status(400).json({error:"Invalid username."});
 const want=req.body&&typeof req.body.follow==="boolean"?req.body.follow:null;
 try{
  const target=await pool.query("SELECT user_id FROM pixora.accounts WHERE LOWER(username)=LOWER($1)",[username]);
  if(!target.rowCount)return res.status(404).json({error:"That account hasn't joined Pixora yet."});
  const targetId=String(target.rows[0].user_id);
  if(targetId===userId)return res.status(400).json({error:"You can't follow your own account."});
  const cur=await pool.query("SELECT manual_follow FROM pixora.follows WHERE follower_id=$1 AND following_id=$2",[userId,targetId]);
  const isManual=!!(cur.rowCount&&cur.rows[0].manual_follow);
  const shouldFollow=want===null?!isManual:want;
  let locked=false;
  if(!shouldFollow){
   if(isManual){
    await pool.query("UPDATE pixora.follows SET manual_follow=FALSE WHERE follower_id=$1 AND following_id=$2",[userId,targetId]);
    await pool.query("DELETE FROM pixora.follows WHERE follower_id=$1 AND following_id=$2 AND manual_follow=FALSE AND emnity_synced=FALSE",[userId,targetId]);
   }
   const still=await pool.query("SELECT 1 FROM pixora.follows WHERE follower_id=$1 AND following_id=$2",[userId,targetId]);
   locked=!!still.rowCount;
  }else if(!isManual){
   await pool.query("INSERT INTO pixora.follows(follower_id,following_id,manual_follow) VALUES($1,$2,TRUE) ON CONFLICT(follower_id,following_id) DO UPDATE SET manual_follow=TRUE",[userId,targetId]);
   notify(targetId,userId,"follow",userId,"started following you",true);
  }
  const rel=await pool.query("SELECT 1 FROM pixora.follows WHERE follower_id=$1 AND following_id=$2",[userId,targetId]);
  const counts=await pool.query("SELECT (SELECT COUNT(*)::int FROM pixora.follows WHERE following_id=$1) AS followers,(SELECT COUNT(*)::int FROM pixora.follows WHERE follower_id=$1) AS following",[targetId]);
  res.json({following:!!rel.rowCount,locked,counts:counts.rows[0]});
 }catch(error){console.error("Pixora follow update failed:",error.message);res.status(500).json({error:"Could not update that follow."});}
});


// Returns a short-lived Cloudinary signature. The API secret never leaves this server.
app.post("/api/cloudinary/signature",requireApiLogin,(req,res)=>{
 const cloudName=process.env.CLOUDINARY_CLOUD_NAME;
 const apiKey=process.env.CLOUDINARY_API_KEY;
 const apiSecret=process.env.CLOUDINARY_API_SECRET;
 const uploadPreset="Pixora_media";
 if(!cloudName||!apiKey||!apiSecret){
  return res.status(503).json({error:"Cloudinary is not fully configured on the server yet."});
 }
 const resourceType=req.body&&req.body.resourceType;
 if(resourceType!=="image"&&resourceType!=="video"){
  return res.status(400).json({error:"Choose an image or video upload."});
 }
 const purpose=req.body&&req.body.purpose==="avatar"?"avatar":"media";
 const timestamp=Math.floor(Date.now()/1000);
 const folder=purpose==="avatar"?"pixora/avatars":"pixora";
 const params={
  allowed_formats:purpose==="avatar"?"jpg,jpeg,png,webp":"gif,jpg,jpeg,mov,mp4,png,webm,webp",
  folder,
  timestamp,
  upload_preset:uploadPreset
 };
 const toSign=Object.keys(params).sort().map(key=>key+"="+params[key]).join("&");
 const signature=crypto.createHash("sha1").update(toSign+apiSecret).digest("hex");
 res.json({cloudName,apiKey,uploadPreset,resourceType,timestamp,folder:params.folder,allowedFormats:params.allowed_formats,signature,purpose});
});



app.post("/api/account/avatar",requireApiLogin,async(req,res)=>{
 const userId=String(req.session.user.id),mode=req.body&&req.body.mode;
 try{
  if(mode==="emnity"){
   await pool.query("UPDATE pixora.accounts SET avatar_url=NULL,avatar_source='emnity',updated_at=NOW() WHERE user_id=$1",[userId]);
   return res.json({ok:true,avatarUrl:req.session.user.avatarData||null,avatarSource:"emnity"});
  }
  const publicId=String(req.body&&req.body.publicId||"");
  if(!/^[A-Za-z0-9_./-]{1,240}$/.test(publicId)||publicId.includes("..")||!publicId.startsWith("pixora/avatars/"))return res.status(400).json({error:"That profile picture upload could not be verified."});
  const cloudName=process.env.CLOUDINARY_CLOUD_NAME,apiKey=process.env.CLOUDINARY_API_KEY,apiSecret=process.env.CLOUDINARY_API_SECRET;
  if(!cloudName||!apiKey||!apiSecret)return res.status(503).json({error:"Cloudinary is not fully configured."});
  const encodedId=publicId.split("/").map(encodeURIComponent).join("/");
  const assetResponse=await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/resources/image/upload/"+encodedId,{headers:{Authorization:"Basic "+Buffer.from(apiKey+":"+apiSecret).toString("base64")}});
  if(!assetResponse.ok)return res.status(400).json({error:"Pixora couldn't verify that image. Please upload it again."});
  const asset=await assetResponse.json(),format=String(asset.format||"").toLowerCase();
  if(asset.public_id!==publicId||asset.resource_type!=="image"||!["jpg","jpeg","png","webp"].includes(format)||Number(asset.bytes)>8*1024*1024||!String(asset.secure_url||"").startsWith("https://"))return res.status(400).json({error:"Use a JPG, PNG, or WebP image up to 8 MB."});
  await pool.query("UPDATE pixora.accounts SET avatar_url=$1,avatar_source='custom',updated_at=NOW() WHERE user_id=$2",[asset.secure_url,userId]);
  res.json({ok:true,avatarUrl:asset.secure_url,avatarSource:"custom"});
 }catch(error){console.error("Pixora avatar update failed:",error.message);res.status(500).json({error:"Could not update your Pixora profile picture."});}
});

function validPostId(value){return /^\d{1,18}$/.test(String(value||""));}

app.delete("/api/posts/:postId",requireApiLogin,async(req,res)=>{
 const postId=String(req.params.postId),userId=String(req.session.user.id);
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 const cloudName=process.env.CLOUDINARY_CLOUD_NAME,apiKey=process.env.CLOUDINARY_API_KEY,apiSecret=process.env.CLOUDINARY_API_SECRET;
 if(!cloudName||!apiKey||!apiSecret)return res.status(503).json({error:"Cloudinary is not fully configured."});
 try{
  const found=await pool.query("SELECT public_id,resource_type FROM pixora.posts WHERE id=$1 AND author_id=$2",[postId,userId]);
  if(!found.rowCount)return res.status(404).json({error:"That content was not found on your account."});
  const asset=found.rows[0],timestamp=Math.floor(Date.now()/1000);
  const toSign="public_id="+asset.public_id+"&timestamp="+timestamp+apiSecret;
  const signature=crypto.createHash("sha1").update(toSign).digest("hex");
  const body=new URLSearchParams({public_id:asset.public_id,timestamp:String(timestamp),api_key:apiKey,signature});
  const cloudResponse=await fetch("https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/"+asset.resource_type+"/destroy",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
  const cloudResult=await cloudResponse.json();
  if(!cloudResponse.ok||!["ok","not found"].includes(String(cloudResult.result||"").toLowerCase()))return res.status(502).json({error:"Cloudinary couldn't remove the media. Your Pixora content was not deleted."});
  await pool.query("DELETE FROM pixora.posts WHERE id=$1 AND author_id=$2",[postId,userId]);
  res.json({ok:true,deleted:true});
 }catch(error){console.error("Pixora content deletion failed:",error.message);res.status(500).json({error:"Could not delete this content."});}
});

app.post("/api/posts/:postId/like",requireApiLogin,async(req,res)=>{
 const postId=String(req.params.postId),userId=String(req.session.user.id);
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 const want=req.body&&typeof req.body.liked==="boolean"?req.body.liked:null;
 try{
  const exists=await pool.query("SELECT author_id FROM pixora.posts WHERE id=$1",[postId]);
  if(!exists.rowCount)return res.status(404).json({error:"Post not found."});
  const has=await pool.query("SELECT 1 FROM pixora.post_likes WHERE post_id=$1 AND user_id=$2",[postId,userId]);
  const shouldLike=want===null?!has.rowCount:want;
  if(shouldLike&&!has.rowCount){
   await pool.query("INSERT INTO pixora.post_likes(post_id,user_id,username) VALUES($1,$2,$3) ON CONFLICT(post_id,user_id) DO NOTHING",[postId,userId,String(req.session.user.username)]);
   notify(exists.rows[0].author_id,userId,"like",postId,"liked your post",true);
  }else if(!shouldLike&&has.rowCount){
   await pool.query("DELETE FROM pixora.post_likes WHERE post_id=$1 AND user_id=$2",[postId,userId]);
  }
  const count=await pool.query("SELECT COUNT(*)::int AS count FROM pixora.post_likes WHERE post_id=$1",[postId]);
  res.json({liked:shouldLike,likeCount:count.rows[0].count});
 }catch(error){console.error("Pixora like failed:",error.message);res.status(500).json({error:"Could not update like."});}
});
app.get("/api/posts/:postId/comments",requireApiLogin,async(req,res)=>{
 const postId=String(req.params.postId);
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 try{
  const result=await pool.query("SELECT id,username,display_name,body,created_at FROM pixora.post_comments WHERE post_id=$1 ORDER BY id ASC LIMIT 100",[postId]);
  res.json({comments:result.rows.map(row=>({id:String(row.id),username:row.username,displayName:row.display_name,body:row.body,createdAt:row.created_at}))});
 }catch(error){console.error("Pixora comments read failed:",error.message);res.status(500).json({error:"Could not load comments."});}
});
app.post("/api/posts/:postId/comments",requireApiLogin,async(req,res)=>{
 const postId=String(req.params.postId),body=String(req.body.body||"").trim();
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 if(!body||body.length>1000)return res.status(400).json({error:"Comments must be between 1 and 1,000 characters."});
 try{
  const inserted=await pool.query("INSERT INTO pixora.post_comments(post_id,user_id,username,display_name,body) SELECT id,$2,$3,$4,$5 FROM pixora.posts WHERE id=$1 RETURNING id,username,display_name,body,created_at",[postId,String(req.session.user.id),String(req.session.user.username),String(req.session.user.displayName||req.session.user.username),body]);
  if(!inserted.rowCount)return res.status(404).json({error:"Post not found."});
  const row=inserted.rows[0];
  pool.query("SELECT author_id FROM pixora.posts WHERE id=$1",[postId]).then(r=>{if(r.rowCount)notify(r.rows[0].author_id,String(req.session.user.id),"comment",postId,body,false);}).catch(()=>{});
  res.status(201).json({comment:{id:String(row.id),username:row.username,displayName:row.display_name,body:row.body,createdAt:row.created_at}});
 }catch(error){console.error("Pixora comment create failed:",error.message);res.status(500).json({error:"Could not publish comment."});}
});
app.post("/api/posts/:postId/save",requireApiLogin,async(req,res)=>{
 const postId=String(req.params.postId),userId=String(req.session.user.id);
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 const want=req.body&&typeof req.body.saved==="boolean"?req.body.saved:null;
 try{
  const exists=await pool.query("SELECT 1 FROM pixora.posts WHERE id=$1",[postId]);
  if(!exists.rowCount)return res.status(404).json({error:"Post not found."});
  const has=await pool.query("SELECT 1 FROM pixora.post_saves WHERE post_id=$1 AND user_id=$2",[postId,userId]);
  const shouldSave=want===null?!has.rowCount:want;
  if(shouldSave&&!has.rowCount)await pool.query("INSERT INTO pixora.post_saves(post_id,user_id) VALUES($1,$2) ON CONFLICT(post_id,user_id) DO NOTHING",[postId,userId]);
  else if(!shouldSave&&has.rowCount)await pool.query("DELETE FROM pixora.post_saves WHERE post_id=$1 AND user_id=$2",[postId,userId]);
  const count=await pool.query("SELECT COUNT(*)::int AS count FROM pixora.post_saves WHERE post_id=$1",[postId]);
  res.json({saved:shouldSave,saveCount:count.rows[0].count});
 }catch(error){console.error("Pixora save failed:",error.message);res.status(500).json({error:"Could not update saved posts."});}
});
app.post("/api/posts/:postId/share",requireApiLogin,async(req,res)=>{
 const postId=String(req.params.postId);
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 try{
  const result=await pool.query("INSERT INTO pixora.post_shares(post_id,user_id) SELECT id,$2 FROM pixora.posts WHERE id=$1 RETURNING id",[postId,String(req.session.user.id)]);
  if(!result.rowCount)return res.status(404).json({error:"Post not found."});
  const count=await pool.query("SELECT COUNT(*)::int AS count FROM pixora.post_shares WHERE post_id=$1",[postId]);
  res.json({shareCount:count.rows[0].count});
 }catch(error){console.error("Pixora share failed:",error.message);res.status(500).json({error:"Could not record share."});}
});

app.get("/api/stories",requireApiLogin,async(req,res)=>{
 try{
  const result=await pool.query("SELECT p.id,p.username,p.display_name,p.resource_type,p.secure_url,p.caption,p.overlay_text,p.created_at,p.expires_at FROM pixora.posts p WHERE p.content_type='story' AND p.expires_at>NOW() ORDER BY p.created_at DESC LIMIT 100");
  res.json({stories:result.rows.map(row=>({id:String(row.id),username:row.username,displayName:row.display_name,resourceType:row.resource_type,secureUrl:row.secure_url,caption:row.caption,overlayText:row.overlay_text,createdAt:row.created_at,expiresAt:row.expires_at}))});
 }catch(error){console.error("Pixora stories query failed:",error.message);res.status(500).json({error:"Could not load Stories."});}
});
app.get("/api/posts/:postId(\\d+)",requireApiLogin,async(req,res)=>{
 const uid=String(req.session.user.id),postId=String(req.params.postId);
 if(!validPostId(postId))return res.status(400).json({error:"Invalid post."});
 try{
  const result=await pool.query("SELECT "+POST_COLUMNS+" FROM pixora.posts p LEFT JOIN pixora.accounts a ON a.user_id=p.author_id WHERE p.id=$2 AND (p.content_type<>'story' OR p.expires_at>NOW() OR p.author_id=$1)",[uid,postId]);
  if(!result.rowCount)return res.status(404).json({error:"That post is no longer available."});
  res.json({post:mapPost(result.rows[0],uid)});
 }catch(error){console.error("Pixora single post failed:",error.message);res.status(500).json({error:"Could not load that post."});}
});
app.get("/api/posts",requireApiLogin,async(req,res)=>{
 const type=String(req.query.type||"all");
 if(!["all","post","spark","saved","following","mine"].includes(type))return res.status(400).json({error:"Invalid feed type."});
 const limit=Math.min(Math.max(Number(req.query.limit)||20,1),30);
 const before=req.query.before?String(req.query.before):null;
 try{
  const values=[String(req.session.user.id)];let where="";
  if(type==="saved")where="WHERE EXISTS(SELECT 1 FROM pixora.post_saves s WHERE s.post_id=p.id AND s.user_id=$1)";
  else if(type==="mine")where="WHERE p.author_id=$1";
  else if(type==="following")where="WHERE p.content_type<>'story' AND EXISTS(SELECT 1 FROM pixora.follows f WHERE f.follower_id=$1 AND f.following_id=p.author_id)";
  else if(type!=="all"){values.push(type);where="WHERE p.content_type=$"+values.length;}
  else where="WHERE p.content_type<>'story'";
  if(before&&/^\d+$/.test(before)){values.push(before);where+=(where?" AND ":"WHERE ")+"p.id<$"+values.length;}
  if(type!=="mine")values.push(limit);
  const result=await pool.query("SELECT "+POST_COLUMNS+" FROM pixora.posts p LEFT JOIN pixora.accounts a ON a.user_id=p.author_id "+where+" ORDER BY p.id DESC"+(type==="mine"?"":" LIMIT $"+values.length),values);
  res.json({posts:result.rows.map(row=>mapPost(row,req.session.user.id))});
 }catch(error){console.error("Pixora posts query failed:",error.message);res.status(500).json({error:"Could not load Pixora posts."});}
});

app.post("/api/posts",requireApiLogin,async(req,res)=>{
 const user=req.session.user;
 const publicId=String(req.body.publicId||"");
 const resourceType=String(req.body.resourceType||"");
 const contentType=String(req.body.contentType||"");
 const caption=String(req.body.caption||"").trim().slice(0,2200);
 const overlayText=String(req.body.overlayText||"").trim().slice(0,100);
 if(!["image","video"].includes(resourceType)||!["post","spark","story"].includes(contentType))return res.status(400).json({error:"Choose a valid post type and media type."});
 if(contentType==="spark"&&resourceType!=="video")return res.status(400).json({error:"Sparks must contain a video."});
 if(!/^[A-Za-z0-9_-][A-Za-z0-9_./-]{0,240}$/.test(publicId)||publicId.includes(".."))return res.status(400).json({error:"That uploaded media could not be verified."});
 const cloudName=process.env.CLOUDINARY_CLOUD_NAME,apiKey=process.env.CLOUDINARY_API_KEY,apiSecret=process.env.CLOUDINARY_API_SECRET;
 if(!cloudName||!apiKey||!apiSecret)return res.status(503).json({error:"Cloudinary is not fully configured."});
 try{
  const encodedId=publicId.split("/").map(encodeURIComponent).join("/");
  const assetUrl="https://api.cloudinary.com/v1_1/"+encodeURIComponent(cloudName)+"/resources/"+resourceType+"/upload/"+encodedId;
  const assetResponse=await fetch(assetUrl,{headers:{Authorization:"Basic "+Buffer.from(apiKey+":"+apiSecret).toString("base64")}});
  if(!assetResponse.ok)return res.status(400).json({error:"Pixora couldn't verify the uploaded media. Please upload it again."});
  const asset=await assetResponse.json();
  const allowedFormats=["gif","jpg","jpeg","mov","mp4","png","webm","webp"];
  const inPixoraFolder=asset.asset_folder==="pixora"||asset.folder==="pixora"||publicId.startsWith("pixora/");
  const expectedPrefix="https://res.cloudinary.com/"+cloudName+"/";
  const assetFormat=String(asset.format||"").toLowerCase();
  const validSparkVideoFormats=["mp4","mov","webm"];
  if(asset.public_id!==publicId||asset.resource_type!==resourceType||!inPixoraFolder||!String(asset.secure_url||"").startsWith(expectedPrefix)||!allowedFormats.includes(assetFormat)||(contentType==="spark"&&(resourceType!=="video"||!validSparkVideoFormats.includes(assetFormat)))){
   return res.status(400).json({error:"The uploaded media doesn't match Pixora's upload requirements."});
  }
  if(Number(asset.bytes)>50*1024*1024)return res.status(413).json({error:"Media must be 50 MB or smaller."});
  const inserted=await pool.query(
   "INSERT INTO pixora.posts(author_id,username,display_name,content_type,resource_type,public_id,secure_url,format,bytes,duration,caption,overlay_text,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,CASE WHEN $13::boolean THEN NOW()+INTERVAL '24 hours' ELSE NULL END) RETURNING id",
   [String(user.id),String(user.username),String(user.displayName||user.username),contentType,resourceType,publicId,asset.secure_url,String(asset.format),Number(asset.bytes),asset.duration?Number(asset.duration):null,caption,overlayText,contentType==="story"]
  );
  res.status(201).json({ok:true,id:String(inserted.rows[0].id),contentType});
 }catch(error){
  if(error.code==="23505")return res.status(409).json({error:"This media has already been published."});
  console.error("Pixora publish failed:",error.message);res.status(500).json({error:"Could not publish your Pixora content."});
 }
});

app.get("/api/health",async(_req,res)=>{
 let database="unavailable";
 try{await pool.query("SELECT 1");database="connected";}catch(error){console.error("Pixora database health check failed:",error.message);}
 res.json({ok:true,app:"Pixora",stage:2,mode:"emnity-sso",database});
});
app.use((req,res,next)=>{if(req.path==="/index.html"&&!req.session.user)return res.redirect(303,"/login");next();});
app.use(express.static(path.join(__dirname,"public"),{index:false,etag:true,maxAge:process.env.NODE_ENV==="production"?"1h":0}));
app.get("/",requireLogin,(_req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.get("*",(_req,res)=>res.redirect(303,"/login"));
let server;
async function start(){
 try{
  // iOS Safari expects a raster Apple touch icon; generate it from Pixora's source mark.
  try{
   const publicDir=path.join(__dirname,"public");
   const iconSource=path.join(publicDir,"pixora-mark.svg");
   for(const size of [180,192,512]){
    await sharp(iconSource).resize(size,size,{fit:"contain",background:"#000000"}).png().toFile(path.join(publicDir,"pixora-icon-"+size+".png"));
   }
  }catch(iconError){console.error("Pixora icon generation skipped:",iconError.message);}
  await pool.query('CREATE SCHEMA IF NOT EXISTS "pixora"');
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.accounts(user_id TEXT PRIMARY KEY,username VARCHAR(20) NOT NULL UNIQUE,display_name VARCHAR(32) NOT NULL,site_role VARCHAR(64) NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await pool.query("ALTER TABLE pixora.accounts ADD COLUMN IF NOT EXISTS avatar_url TEXT");
  await pool.query("ALTER TABLE pixora.accounts ADD COLUMN IF NOT EXISTS avatar_source VARCHAR(12) NOT NULL DEFAULT 'emnity'");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS pixora_accounts_username_lower_idx ON pixora.accounts(LOWER(username))");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.follows(id BIGSERIAL PRIMARY KEY,follower_id TEXT NOT NULL REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,following_id TEXT NOT NULL REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(follower_id,following_id),CHECK(follower_id<>following_id))");
  await pool.query("ALTER TABLE pixora.follows ADD COLUMN IF NOT EXISTS emnity_synced BOOLEAN NOT NULL DEFAULT FALSE");
  await pool.query("ALTER TABLE pixora.follows ADD COLUMN IF NOT EXISTS manual_follow BOOLEAN NOT NULL DEFAULT TRUE");
  await pool.query("CREATE INDEX IF NOT EXISTS pixora_follows_following_idx ON pixora.follows(following_id,created_at DESC)");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.posts(id BIGSERIAL PRIMARY KEY,author_id TEXT NOT NULL,username VARCHAR(20) NOT NULL,display_name VARCHAR(32) NOT NULL,content_type VARCHAR(12) NOT NULL CHECK(content_type IN ('post','spark','story')),resource_type VARCHAR(8) NOT NULL CHECK(resource_type IN ('image','video')),public_id TEXT NOT NULL UNIQUE,secure_url TEXT NOT NULL,format VARCHAR(12) NOT NULL,bytes BIGINT NOT NULL,duration NUMERIC(12,3),caption VARCHAR(2200) NOT NULL DEFAULT '',overlay_text VARCHAR(100) NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),expires_at TIMESTAMPTZ,CHECK(content_type <> 'spark' OR resource_type='video'))");
  await pool.query("ALTER TABLE pixora.posts DROP CONSTRAINT IF EXISTS posts_content_type_check");
  await pool.query("ALTER TABLE pixora.posts ADD CONSTRAINT posts_content_type_check CHECK(content_type IN ('post','spark','story'))");
  await pool.query("ALTER TABLE pixora.posts ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ");
  await pool.query("CREATE INDEX IF NOT EXISTS pixora_stories_expiry_idx ON pixora.posts(expires_at DESC) WHERE content_type='story'");
  await pool.query('CREATE INDEX IF NOT EXISTS pixora_posts_feed_idx ON pixora.posts(content_type,id DESC)');
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.post_likes(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES pixora.posts(id) ON DELETE CASCADE,user_id TEXT NOT NULL,username VARCHAR(20) NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(post_id,user_id))");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.post_comments(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES pixora.posts(id) ON DELETE CASCADE,user_id TEXT NOT NULL,username VARCHAR(20) NOT NULL,display_name VARCHAR(32) NOT NULL,body VARCHAR(1000) NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await pool.query("CREATE INDEX IF NOT EXISTS pixora_comments_post_idx ON pixora.post_comments(post_id,id)");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.post_saves(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES pixora.posts(id) ON DELETE CASCADE,user_id TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(post_id,user_id))");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.post_shares(id BIGSERIAL PRIMARY KEY,post_id BIGINT NOT NULL REFERENCES pixora.posts(id) ON DELETE CASCADE,user_id TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.conversations(id BIGSERIAL PRIMARY KEY,member_one TEXT NOT NULL REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,member_two TEXT NOT NULL REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(member_one,member_two),CHECK(member_one<>member_two))");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.messages(id BIGSERIAL PRIMARY KEY,conversation_id BIGINT NOT NULL REFERENCES pixora.conversations(id) ON DELETE CASCADE,sender_id TEXT NOT NULL REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,body VARCHAR(2000) NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),read_at TIMESTAMPTZ)");
  await pool.query("CREATE INDEX IF NOT EXISTS pixora_messages_conversation_idx ON pixora.messages(conversation_id,id DESC)");
  await pool.query("CREATE TABLE IF NOT EXISTS pixora.notifications(id BIGSERIAL PRIMARY KEY,recipient_id TEXT NOT NULL REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,actor_id TEXT REFERENCES pixora.accounts(user_id) ON DELETE CASCADE,kind VARCHAR(20) NOT NULL,entity_id TEXT,body VARCHAR(240) NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),read_at TIMESTAMPTZ)");
  await pool.query("CREATE INDEX IF NOT EXISTS pixora_notifications_user_idx ON pixora.notifications(recipient_id,id DESC)");

  server=app.listen(PORT,"0.0.0.0",()=>console.log("Pixora is running on port "+PORT));
 }catch(error){
  console.error("Pixora database initialization failed:",error.message);
  await pool.end();
  process.exit(1);
 }
}
async function shutdown(){
 if(!server){await pool.end();process.exit(0);return;}
 server.close(async()=>{await pool.end();process.exit(0);});
}
process.on("SIGTERM",shutdown);process.on("SIGINT",shutdown);
start();
