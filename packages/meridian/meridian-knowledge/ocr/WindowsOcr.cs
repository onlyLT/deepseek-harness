// Offline Windows OCR worker. Each request is a single base64-encoded image.
// Pixel boxes come from OcrWord. Windows does not report recognition confidence.
using System;
using System.Collections.Generic;
using System.Text;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

internal static class WindowsOcr {
    private static T Wait<T>(IAsyncOperation<T> pending) {
        var status = (IAsyncInfo)pending;
        try {
            while (status.Status == AsyncStatus.Started) System.Threading.Thread.Sleep(5);
            return pending.GetResults();
        } finally { status.Close(); }
    }

    private static object Read(OcrEngine engine, string encoded, int maxPixels, int maxBlocks) {
        using (var stream = new InMemoryRandomAccessStream()) {
            using (var writer = new DataWriter(stream)) {
                writer.WriteBytes(Convert.FromBase64String(encoded));
                Wait<uint>(writer.StoreAsync());
                writer.DetachStream();
            }
            stream.Seek(0);
            var decoder = Wait(BitmapDecoder.CreateAsync(stream));
            var w = decoder.PixelWidth;
            var h = decoder.PixelHeight;
            if (decoder.FrameCount != 1 || (long)w*h > maxPixels || Math.Max(w,h) > OcrEngine.MaxImageDimension) {
                throw new ArgumentException("Image exceeds OCR limits.");
            }
            using (var bitmap = Wait(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied))) {
                var result = Wait(engine.RecognizeAsync(bitmap));
                var words = new List<object>();
                foreach (var line in result.Lines) {
                    foreach (var word in line.Words) {
                        if (words.Count >= maxBlocks) throw new ArgumentException("Too many words.");
                        var r = word.BoundingRect;
                        words.Add(new { text=word.Text, x=(int)r.X, y=(int)r.Y, width=(int)r.Width, height=(int)r.Height });
                    }
                }
                return new { width=w, height=h, blocks=words };
            }
        }
    }

    public static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length != 3) return 2;
        var engine = OcrEngine.TryCreateFromLanguage(new Language(args[0]));
        if (engine == null) return 3;
        int pixels = int.Parse(args[1]), blocks = int.Parse(args[2]);
        var json = new JavaScriptSerializer();
        Console.WriteLine("ready");
        string input;
        while ((input = Console.ReadLine()) != null) {
            try { Console.WriteLine(json.Serialize(Read(engine,input,pixels,blocks))); }
            catch (Exception) { Console.WriteLine("failed"); }
        }
        return 0;
    }
}
