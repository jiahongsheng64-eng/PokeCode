package app.safecode.phone;

import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.*;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.security.keystore.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.X509Certificate;
import java.security.cert.CertificateException;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.*;

public final class Main extends Activity {
    static final String ORIGIN="https://app.safecode.invalid/";
    static final String KEY="SafeCodePair";
    private final ExecutorService pool=Executors.newFixedThreadPool(3);
    private WebView web;
    private volatile Peer linked, candidate;
    private String relay="";
    private ConnectivityManager networks;
    private final ConnectivityManager.NetworkCallback changes=new ConnectivityManager.NetworkCallback(){
        @Override public void onAvailable(Network network){
            Peer p=linked;
            if(p!=null)p.routes.networkChanged();
        }
        @Override public void onCapabilitiesChanged(Network network,NetworkCapabilities caps){
            Peer p=linked;
            if(p!=null)p.routes.cellular(caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                &&!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)&&!caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN));
        }
    };

    @Override public void onCreate(Bundle state) {
        if((getResources().getConfiguration().uiMode&android.content.res.Configuration.UI_MODE_NIGHT_MASK)==android.content.res.Configuration.UI_MODE_NIGHT_YES)
            setTheme(android.R.style.Theme_Material_NoActionBar);
        super.onCreate(state);
        try(BufferedReader in=new BufferedReader(new InputStreamReader(getAssets().open("relay.txt"),StandardCharsets.US_ASCII))){
            String host=in.readLine();
            if(host!=null&&host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")&&
               InetAddress.getByName(host).getHostAddress().equals(host)&&!PhoneRoutes.validLan(host))relay=host;
        }catch(IOException ignored){}
        try {
            String data=getPreferences(0).getString("link",null);
            if(data!=null)linked=new Peer(new JSONObject(unseal(data)),relay);
        } catch(Exception ignored){getPreferences(0).edit().clear().apply();}
        networks=getSystemService(ConnectivityManager.class);
        networks.registerDefaultNetworkCallback(changes);
        web=new WebView(this);
        web.setBackgroundColor(Color.rgb(250,249,246));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        // Only the exact assets below are served. Every other request returns an empty stream.
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                String url=req.getUrl().toString();
                if(url.startsWith(ORIGIN)){
                    String file=url.substring(ORIGIN.length());
                    if(file.matches("index\\.html|style\\.css|app\\.js|model\\.js|logo\\.svg")){
                        String mime=file.endsWith(".html")?"text/html":file.endsWith(".css")?"text/css":file.endsWith(".svg")?"image/svg+xml":"application/javascript";
                        try{return new WebResourceResponse(mime,"UTF-8",getAssets().open(file));}catch(IOException ignored){}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(),"Phone");
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        FrameLayout frame=new FrameLayout(this);
        frame.addView(web);
        frame.setOnApplyWindowInsetsListener((v,wi)->{
            if(Build.VERSION.SDK_INT>=30){
                android.graphics.Insets i=wi.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            }
            return wi;
        });
        setContentView(frame);
        web.loadUrl(ORIGIN+"index.html");
    }
    private void emit(String name,String value){
        runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.receive("+JSONObject.quote(name)+","+JSONObject.quote(value)+")",null);});
    }
    private void scan(){
        if(checkSelfPermission(android.Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)
            startActivityForResult(new Intent(this,Scan.class),1);
        else requestPermissions(new String[]{android.Manifest.permission.CAMERA},1);
    }
    @Override public void onRequestPermissionsResult(int id,String[] p,int[] r){
        if(r.length>0&&r[0]==PackageManager.PERMISSION_GRANTED)scan();else emit("error","请允许相机权限后再扫码");
    }
    @Override protected void onActivityResult(int id,int result,Intent data){
        super.onActivityResult(id,result,data);
        if(result!=RESULT_OK||data==null){if(result==2)emit("error","相机不可用，请检查权限");return;}
        try{
            candidate=new Peer(Peer.parse(data.getStringExtra("qr")),relay);
            emit("scan",candidate.code());
        }catch(Exception ex){emit("error","请扫描电脑上 PokeCode 的配对码");}
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("window.back?.()",result->{if(!"true".equals(result))moveTaskToBack(true);});
    }
    @Override protected void onResume(){
        super.onResume();
        Peer current=linked;
        if(current!=null)current.routes.networkChanged();
    }
    @Override protected void onDestroy(){networks.unregisterNetworkCallback(changes);pool.shutdownNow();web.destroy();super.onDestroy();}

    private SecretKey key() throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(ks.containsAlias(KEY))return (SecretKey)ks.getKey(KEY,null);
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return gen.generateKey();
    }
    private String seal(String raw) throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        return Base64.encodeToString(c.getIV(),2)+"."+Base64.encodeToString(c.doFinal(raw.getBytes(StandardCharsets.UTF_8)),2);
    }
    private String unseal(String data) throws Exception{
        String[] pieces=data.split("\\.");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(pieces[0],2)));
        return new String(c.doFinal(Base64.decode(pieces[1],2)),StandardCharsets.UTF_8);
    }
    public final class Bridge {
        @JavascriptInterface public boolean paired(){return linked!=null;}
        @JavascriptInterface public void scanCode(){runOnUiThread(Main.this::scan);}
        @JavascriptInterface public void cancel(){synchronized(Main.this){candidate=null;}}
        @JavascriptInterface public void forget(){synchronized(Main.this){candidate=null;linked=null;getPreferences(0).edit().clear().apply();}}
        @JavascriptInterface public void theme(boolean night){runOnUiThread(()->{
            int color=Color.parseColor(night?"#1e1d1c":"#faf9f6");
            getWindow().getDecorView().setBackgroundColor(color);
            getWindow().setStatusBarColor(color);getWindow().setNavigationBarColor(color);
            if(Build.VERSION.SDK_INT>=30){
                int light=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                getWindow().getInsetsController().setSystemBarsAppearance(night?0:light,light);
            } else getWindow().getDecorView().setSystemUiVisibility(night?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        });}
        @JavascriptInterface public void copy(String value){
            runOnUiThread(()->((ClipboardManager)getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("PokeCode",value)));
        }
        @JavascriptInterface public void request(String id,String raw){
            if(!id.matches("[0-9]+"))return;
            pool.execute(()->{
                try{
                    JSONObject body=new JSONObject(raw);
                    boolean pairing="pair".equals(body.getString("op"));
                    Peer p=pairing?candidate:linked;
                    if(p==null)throw new IOException();
                    if(pairing)body.put("ticket",p.ticket);
                    String result=p.routes.post(body);
                    synchronized(Main.this){
                        if(p!=(pairing?candidate:linked))throw new IOException();
                        if(pairing && new JSONObject(result).getBoolean("paired")){
                            String saved=seal(p.saved().toString());
                            if(!getPreferences(0).edit().putString("link",saved).commit())throw new IOException();
                            linked=p;candidate=null;
                        }else if(!pairing&&!p.lastSaved.equals(p.routes.address())){
                            String address=p.routes.address();
                            getPreferences(0).edit().putString("link",seal(p.saved().toString())).apply();
                            p.lastSaved=address;
                        }
                    }
                    emit("channel",p.routes.channel());
                    emit(id,result);
                }catch(SecurityException ex){emit(id,"!denied");}
                catch(SSLException ex){emit(id,"!pin");}
                catch(Exception ex){emit(id,"!offline");}
            });
        }
    }
    static String hex(byte[] bytes){
        StringBuilder out=new StringBuilder();
        for(byte b:bytes)out.append(String.format(java.util.Locale.ROOT,"%02X",b&255));
        return out.toString();
    }
    static final class Peer {
        final String pin,token,ticket;
        final PhoneRoutes routes;
        String lastSaved;
        static JSONObject parse(String qr)throws Exception{
            String[] parts=qr.split(":");
            if(parts.length!=5||!"SC1".equals(parts[0])||!"38761".equals(parts[2])||
                !parts[1].matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")||
                !parts[3].matches("[A-F0-9]{64}")||!parts[4].matches("[A-F0-9]{48}"))throw new IOException();
            String[] octets=parts[1].split("\\.");
            for(String s:octets)if(Integer.parseInt(s)>255||!s.equals(Integer.toString(Integer.parseInt(s))))throw new IOException();
            InetAddress addr=InetAddress.getByName(parts[1]);
            if(!addr.isSiteLocalAddress()&&!(octets[0].equals("100")&&(addr.getAddress()[1]&192)==64))throw new IOException();
            byte[] secret=new byte[32];new SecureRandom().nextBytes(secret);
            return new JSONObject().put("ip",parts[1]).put("pin",parts[3]).put("ticket",parts[4]).put("token",hex(secret));
        }
        Peer(JSONObject cfg,String relay)throws Exception{
            lastSaved=cfg.getString("ip");pin=cfg.getString("pin");token=cfg.getString("token");ticket=cfg.optString("ticket");
            if(!PhoneRoutes.validLan(lastSaved))throw new IOException();
            SSLContext ctx=SSLContext.getInstance("TLS");
            ctx.init(null,new TrustManager[]{new X509TrustManager(){
                public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
                public void checkClientTrusted(X509Certificate[] c,String a)throws CertificateException{throw new CertificateException();}
                public void checkServerTrusted(X509Certificate[] c,String a)throws CertificateException{
                    if(c==null||c.length==0)throw new CertificateException();
                    c[0].checkValidity();
                    try{
                        if(!hex(MessageDigest.getInstance("SHA-256").digest(c[0].getEncoded())).equals(pin))throw new CertificateException();
                    }catch(NoSuchAlgorithmException e){throw new CertificateException(e);}
                }
            }},null);
            routes=new PhoneRoutes(lastSaved,relay,token,pin,ctx.getSocketFactory());
        }
        JSONObject saved()throws Exception{return new JSONObject().put("ip",routes.address()).put("pin",pin).put("token",token);}
        String code()throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII))).substring(0,8);}
    }
}
