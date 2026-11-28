import instaloader

L = instaloader.Instaloader(
    download_pictures=False,
    download_videos=False,
    download_video_thumbnails=False,
    save_metadata=False
)

hashtag_name = "technology"

try:
    hashtag = instaloader.Hashtag.from_name(L.context, hashtag_name)

    print(f"Hashtag: #{hashtag_name}")
    print("Fetching recent posts...\n")

    for index, post in enumerate(hashtag.get_posts(), start=1):
        print("Post:", index)
        print("Caption:", (post.caption or "")[:150])
        print("Type:", "Video" if post.is_video else "Image")
        print("URL:", post.url)
        print("Post link:", f"https://www.instagram.com/p/{post.shortcode}/")
        print("-" * 40)

        if index >= 5:
            break

except Exception as error:
    print("Error:", error)