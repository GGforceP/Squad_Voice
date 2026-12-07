using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

namespace SquadVoice {
    internal static class MediaArtwork {
        private const int IconBytes = 1536;
        private const int CoverBytes = 2560;
        private const int MaxCoverInputBytes = 2 * 1024 * 1024;
        private static readonly ImageCodecInfo Jpeg = ImageCodecInfo.GetImageEncoders().First(codec => codec.FormatID == ImageFormat.Jpeg.Guid);

        public static string ProcessIcon(int pid) {
            try {
                using (var process = Process.GetProcessById(pid))
                using (var icon = Icon.ExtractAssociatedIcon(process.MainModule.FileName)) {
                    if (icon == null) return null;
                    using (var original = icon.ToBitmap()) {
                        foreach (int size in new[] { 32, 24, 20 }) {
                            using (var bitmap = Resize(original, size, true))
                            using (var png = new MemoryStream()) {
                                bitmap.Save(png, ImageFormat.Png);
                                if (png.Length <= IconBytes) return Convert.ToBase64String(png.ToArray());
                            }
                        }
                    }
                }
            } catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
            catch (ExternalException) { }
            catch (IOException) { }
            return null;
        }

        public static string Cover(Stream stream) {
            try {
                if (stream.Length <= 0 || stream.Length > MaxCoverInputBytes) return null;
                using (var image = Image.FromStream(stream)) {
                    if (image.Width > 4096 || image.Height > 4096) return null;
                    return EncodeCover(image);
                }
            } catch (ArgumentException) { return null; }
            catch (ExternalException) { return null; }
            catch (IOException) { return null; }
        }

        private static string EncodeCover(Image image) {
            foreach (int size in new[] { 96, 64 }) {
                using (var bitmap = Resize(image, size, false)) {
                    foreach (long quality in new[] { 76L, 60L, 46L }) {
                        using (var parameters = new EncoderParameters(1))
                        using (var jpeg = new MemoryStream()) {
                            parameters.Param[0] = new EncoderParameter(Encoder.Quality, quality);
                            bitmap.Save(jpeg, Jpeg, parameters);
                            if (jpeg.Length <= CoverBytes) return Convert.ToBase64String(jpeg.ToArray());
                        }
                    }
                }
            }
            return null;
        }

        private static Bitmap Resize(Image source, int size, bool transparent) {
            var bitmap = new Bitmap(size, size, transparent ? PixelFormat.Format32bppArgb : PixelFormat.Format24bppRgb);
            using (var graphics = Graphics.FromImage(bitmap)) {
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                if (!transparent) graphics.Clear(Color.FromArgb(24, 38, 53));
                var scale = Math.Min((double)size / source.Width, (double)size / source.Height);
                var width = Math.Max(1, (int)Math.Round(source.Width * scale));
                var height = Math.Max(1, (int)Math.Round(source.Height * scale));
                graphics.DrawImage(source, new Rectangle((size - width) / 2, (size - height) / 2, width, height));
            }
            return bitmap;
        }

#if QA
        public static string TestCover() {
            using (var image = new Bitmap(96, 96)) using (var graphics = Graphics.FromImage(image)) {
                graphics.Clear(Color.FromArgb(29, 69, 94));
                graphics.FillEllipse(Brushes.DarkTurquoise, 11, 11, 72, 72);
                graphics.FillEllipse(Brushes.MidnightBlue, 31, 31, 32, 32);
                return EncodeCover(image);
            }
        }
#endif
    }
}
