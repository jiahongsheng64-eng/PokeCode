package app.safecode.phone;

import android.app.Activity;
import android.content.Intent;
import android.graphics.*;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.concurrent.*;

@SuppressWarnings("deprecation")
public final class Scan extends Activity implements TextureView.SurfaceTextureListener {
    private Camera camera;
    private final ExecutorService decoder=Executors.newSingleThreadExecutor();
    private boolean ready;
    private TextureView preview;
    @Override protected void onCreate(Bundle b){
        super.onCreate(b);
        FrameLayout layout=new FrameLayout(this);
        layout.setBackgroundColor(Color.BLACK);
        preview=new TextureView(this);preview.setSurfaceTextureListener(this);
        layout.addView(preview);
        TextView title=new TextView(this);
        title.setText("扫描电脑上的配对码\n设置  ›  手机连接");
        title.setTextColor(Color.WHITE);title.setTextSize(18);title.setGravity(Gravity.CENTER);
        title.setPadding(0,100,0,40);title.setBackgroundColor(0x88000000);
        layout.addView(title,new FrameLayout.LayoutParams(-1,-2,Gravity.TOP));
        Button cancel=new Button(this);cancel.setText("取消");cancel.setOnClickListener(v->finish());
        FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER_HORIZONTAL|Gravity.BOTTOM);
        pos.bottomMargin=120;layout.addView(cancel,pos);
        setContentView(layout);
    }
    @Override protected void onResume(){super.onResume();ready=true;start();}
    @Override protected void onPause(){ready=false;release();super.onPause();}
    @Override protected void onDestroy(){decoder.shutdownNow();super.onDestroy();}
    private void release(){if(camera!=null){camera.stopPreview();camera.release();camera=null;}}
    public void onSurfaceTextureAvailable(SurfaceTexture s,int w,int h){start();}
    public boolean onSurfaceTextureDestroyed(SurfaceTexture s){release();return true;}
    public void onSurfaceTextureUpdated(SurfaceTexture s){}
    public void onSurfaceTextureSizeChanged(SurfaceTexture s,int w,int h){}
    private void start(){
        if(!ready||camera!=null||!preview.isAvailable())return;
        try{
            camera=Camera.open();
            Camera.Parameters p=camera.getParameters();
            if(p.getSupportedFocusModes()!=null&&p.getSupportedFocusModes().contains("continuous-picture"))p.setFocusMode("continuous-picture");
            camera.setParameters(p);camera.setDisplayOrientation(90);
            Camera.Size size=p.getPreviewSize();
            int width=preview.getWidth(),height=preview.getHeight();
            float scale=Math.max((float)width/size.height,(float)height/size.width);
            Matrix matrix=new Matrix();matrix.setScale(scale*size.height/width,scale*size.width/height,width/2f,height/2f);
            preview.setTransform(matrix);
            camera.setPreviewTexture(preview.getSurfaceTexture());
            camera.startPreview();next();
        }catch(Exception e){setResult(2);finish();}
    }
    private void next(){
        if(camera==null||!ready||isFinishing())return;
        camera.setOneShotPreviewCallback((bytes,c)->{
            Camera.Size s=c.getParameters().getPreviewSize();
            decoder.execute(()->{
                try{
                    PlanarYUVLuminanceSource src=new PlanarYUVLuminanceSource(bytes,s.width,s.height,0,0,s.width,s.height,false);
                    String result=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(src))).getText();
                    if(result.startsWith("SC1:")){
                        runOnUiThread(()->{if(ready){setResult(RESULT_OK,new Intent().putExtra("qr",result));finish();}});
                        return;
                    }
                }catch(Exception ignored){}
                preview.postDelayed(this::next,160);
            });
        });
    }
}
