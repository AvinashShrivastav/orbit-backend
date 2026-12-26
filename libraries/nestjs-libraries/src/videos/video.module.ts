import { Global, Module } from '@nestjs/common';
import { ImagesSlides } from '@gitroom/nestjs-libraries/videos/images-slides/images.slides';
import { FalVideo, GeminiVideo } from '@gitroom/nestjs-libraries/videos/prompt-video/prompt.video';
import { FalService } from '@gitroom/nestjs-libraries/openai/fal.service';
import { VideoManager } from '@gitroom/nestjs-libraries/videos/video.manager';
import { Seedance } from '@gitroom/nestjs-libraries/videos/seedance/seedance';

@Global()
@Module({
  providers: [ImagesSlides, Seedance, GeminiVideo, FalVideo, FalService, VideoManager],
  get exports() {
    return this.providers;
  },
})
export class VideoModule {}
