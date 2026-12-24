package app.safecode.phone;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.*;
import org.json.JSONObject;

/** A paired phone only accepts the original desktop's end certificate on either route. */
final class PhoneRoutes {
    static final int DIRECT=38761, RELAY=38762;
    private final SSLSocketFactory tls;
    private final String relay,token,pin;
    private final AtomicBoolean checking=new AtomicBoolean();
    private volatile String local;
    private volatile boolean remote;
    private volatile long checkAfter;
    private volatile boolean learned;
    private volatile boolean cellularOnly;

    PhoneRoutes(String address,String relay,String token,String pin,SSLSocketFactory tls) {
        this.local=address;this.relay=relay;this.token=token;this.pin=pin;this.tls=tls;
    }
    String address(){return local;}
    String channel(){return remote?"relay":"lan";}
    void networkChanged(){checkAfter=0;learned=false;}
    void cellular(boolean only){
        if(cellularOnly==only)return;
        cellularOnly=only;
        networkChanged();
        if(only&&!relay.isEmpty())preferRelay();
    }

    static boolean validLan(String ip){
        if(!ip.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}"))return false;
        String[] fields=ip.split("\\.");
        for(String s:fields)if(Integer.parseInt(s)>255||!s.equals(Integer.toString(Integer.parseInt(s))))return false;
        int a=Integer.parseInt(fields[0]),b=Integer.parseInt(fields[1]);
        return a==10||a==172&&b>=16&&b<=31||a==192&&b==168||a==100&&b>=64&&b<=127;
    }

    private boolean matches(SSLSession session){
        try{
            X509Certificate leaf=(X509Certificate)session.getPeerCertificates()[0];
            leaf.checkValidity();
            return Main.hex(MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded())).equals(pin);
        }catch(Exception invalid){return false;}
    }

    private String call(boolean viaRelay,byte[] bytes,boolean probe,boolean[] started)throws IOException{
        String ip=viaRelay?relay:local;
        if(ip.isEmpty())throw new IOException("No endpoint");
        HttpsURLConnection c=(HttpsURLConnection)new URL("https",ip,viaRelay?RELAY:DIRECT,"/v1").openConnection(Proxy.NO_PROXY);
        c.setSSLSocketFactory(tls);
        // The SAN is the address at pairing time; subsequent LAN addresses and the
        // proxy differ. Verify the exact end certificate as well as the requested IP.
        c.setHostnameVerifier((host,session)->ip.equals(host)&&matches(session));
        c.setInstanceFollowRedirects(false);c.setUseCaches(false);
        c.setConnectTimeout(viaRelay?6500:1000);
        c.setReadTimeout(probe?(viaRelay?8000:1500):45000);
        c.setRequestMethod("POST");c.setDoOutput(true);
        c.setRequestProperty("Authorization","Bearer "+token);
        c.setRequestProperty("Content-Type","application/json");
        c.setFixedLengthStreamingMode(bytes.length);
        try{
            c.connect();
            started[0]=true;
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(status==401||status==403)throw new SecurityException();
            if(status!=200)throw new IOException("HTTP "+status);
            try(InputStream in=c.getInputStream();ByteArrayOutputStream buf=new ByteArrayOutputStream()){
                byte[] block=new byte[16384];int count;
                while((count=in.read(block))!=-1){
                    buf.write(block,0,count);
                    if(buf.size()>8*1024*1024)throw new IOException("Response limit");
                }
                return buf.toString("UTF-8");
            }
        }finally{c.disconnect();}
    }

    private void preferRelay(){
        remote=true;checkAfter=System.nanoTime()+15_000_000_000L;
    }
    private void discover()throws IOException{
        String value=call(true,"{\"op\":\"routes\"}".getBytes(StandardCharsets.UTF_8),true,new boolean[1]);
        try{
            String reported=new JSONObject(value).optString("address");
            if(validLan(reported))local=reported;
            learned=true;
        }catch(Exception invalid){throw new IOException("Routes",invalid);}
    }
    private boolean reachable(){
        try{
            call(false,"{\"op\":\"routes\"}".getBytes(StandardCharsets.UTF_8),true,new boolean[1]);
            return true;
        }catch(IOException e){return false;}
    }
    private void probeRoute(){
        if(!checking.compareAndSet(false,true))return;
        try{
            checkAfter=System.nanoTime()+15_000_000_000L;
            if(reachable()){remote=false;return;}
            String before=local;
            try{discover();}catch(IOException unavailable){return;}
            if(!before.equals(local)&&reachable())remote=false;
        }finally{checking.set(false);}
    }

    String post(JSONObject body)throws Exception{
        String op=body.getString("op");
        byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);
        if("pair".equals(op)||relay.isEmpty())return call(false,bytes,false,new boolean[1]);
        if(remote&&!cellularOnly&&(checkAfter==0||System.nanoTime()>=checkAfter))probeRoute();
        boolean viaRelay=remote;
        boolean safe="state".equals(op)||"events".equals(op)||"receipt".equals(op);
        boolean[] started={false};
        try{
            if(viaRelay&&!learned)discover();
            return call(viaRelay,bytes,false,started);
        }catch(IOException failure){
            if(!viaRelay)preferRelay();
            else checkAfter=0;
            // No second write once delivery is uncertain. The workbench checks
            // the original request ID before offering a user-initiated retry.
            if(started[0]&&!safe)throw failure;
            if(viaRelay){
                String result=call(false,bytes,false,new boolean[1]);
                remote=false;return result;
            }
            String before=local;
            discover();
            if(!before.equals(local)&&reachable()){
                remote=false;
                return call(false,bytes,false,new boolean[1]);
            }
            return call(true,bytes,false,new boolean[1]);
        }
    }
}
