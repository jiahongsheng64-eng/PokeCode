using System.IO;
using System.Text.Json;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace PokeCode.Desktop;

internal static class WorkbenchBridge
{
    internal static object PickAttachments()
    {
        var picker=new OpenFileDialog{Title="选择聊天附件",Multiselect=true,
            Filter="支持的附件|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.pdf;*.txt;*.md;*.csv;*.json;*.py;*.js;*.ts;*.cs|所有文件|*.*"};
        if(picker.ShowDialog()!=true)return Array.Empty<object>();
        return ReadAttachments(picker.FileNames);
    }

    internal static object[] ReadAttachments(string[] paths)
    {
        if(paths.Length>5)throw new InvalidOperationException("一次最多添加5个附件。");
        if(paths.Any(Directory.Exists))throw new InvalidOperationException("文件夹不能作为附件，请选择具体文件。");
        if(paths.Sum(path=>new FileInfo(path).Length)>14*1024*1024)
            throw new InvalidOperationException("附件总大小不能超过14 MiB。");
        return paths.Select(path=>
        {
            var info=new FileInfo(path);
            if(info.Length>10*1024*1024)throw new InvalidOperationException(info.Name+" 超过10 MiB附件限制。");
            string extension=info.Extension.ToLowerInvariant();
            string? media=extension switch{".png"=>"image/png",".jpg" or ".jpeg"=>"image/jpeg",".gif"=>"image/gif",".webp"=>"image/webp",".pdf"=>"application/pdf",_=>null};
            object attachment;
            if(media!=null)attachment=new{type=media=="application/pdf"?"document":"image",title=info.Name,source=new{type="base64",media_type=media,data=Convert.ToBase64String(ReadBounded(path,10*1024*1024))}};
            else
            {
                if(!new[]{".txt",".md",".csv",".json",".py",".js",".ts",".cs"}.Contains(extension))
                    throw new InvalidOperationException(info.Name+" 的文件类型暂不支持，请选择图片、PDF 或文本文件。");
                if(info.Length>256*1024)throw new InvalidOperationException(info.Name+" 超过文本附件预览限制。");
                using var reader=new StreamReader(new MemoryStream(ReadBounded(path,256*1024)));var contents=reader.ReadToEnd();
                if(contents.Contains('\0'))throw new InvalidOperationException(info.Name+" 不是有效的文本文件。");
                attachment=new{type="document",source=new{type="text",media_type="text/plain",data=contents},title=info.Name};
            }
            return (object)new{name=info.Name,size=info.Length,attachment};
        }).ToArray();
    }

    private static byte[] ReadBounded(string path,int limit)
    {
        using var file=File.OpenRead(path);long length=file.Length;
        if(length>limit)throw new InvalidOperationException("附件超过大小限制。");
        var bytes=new byte[(int)length];file.ReadExactly(bytes);
        if(file.Length!=length)throw new InvalidOperationException("文件正在变化，请重新添加。");
        return bytes;
    }

    // Called only by an explicit paste gesture. Clipboard access stays on the UI STA thread.
    internal static Task<object[]> PasteAttachmentsAsync()
    {
        try
        {
            uint version=GetClipboardSequenceNumber();
            if(Clipboard.ContainsFileDropList())
            {
                var paths=Clipboard.GetFileDropList().Cast<string>().ToArray();
                if(version!=GetClipboardSequenceNumber())throw new InvalidOperationException("剪贴板已变化，请再粘贴一次。");
                return Task.Run(()=>ReadAttachments(paths));
            }
            if(!Clipboard.ContainsImage())return Task.FromResult(Array.Empty<object>());
            var source=Clipboard.GetImage();if(source==null)return Task.FromResult(Array.Empty<object>());
            if((long)source.PixelWidth*source.PixelHeight>40_000_000)throw new InvalidOperationException("图片像素过大，请缩小后再粘贴。");
            var image=source.Clone();image.Freeze();
            if(version!=GetClipboardSequenceNumber())throw new InvalidOperationException("剪贴板已变化，请再粘贴一次。");
            return Task.Run(()=>
            {
                var encoder=new PngBitmapEncoder();encoder.Frames.Add(BitmapFrame.Create(image));
                using var stream=new MemoryStream();encoder.Save(stream);
                if(stream.Length>10*1024*1024)throw new InvalidOperationException("图片超过10 MiB附件限制，请缩小后再粘贴。");
                string name="粘贴图片-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+".png";
                return new object[]{new{name,size=stream.Length,attachment=new{type="image",title=name,source=new{type="base64",media_type="image/png",data=Convert.ToBase64String(stream.ToArray())}}}};
            });
        }
        catch(COMException){throw new InvalidOperationException("剪贴板暂时被占用，请再粘贴一次。");}
    }

    [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
}
