import '../models.dart';
import '../router.dart';

class LinksPage extends StatelessWidget {
  const LinksPage({super.key});

  @override
  Widget build(BuildContext context) {
    final links = [
      LinkItem(route: AppRoute.f),
      LinkItem(route: AppRoute.g),
      LinkItem(route: AppRoute.h),
    ];
    return ListView.builder(
      itemCount: links.length,
      itemBuilder: (context, index) {
        final item = links[index];
        return ListTile(
          onTap: () {
            // One entry opens a web page instead of its route.
            if (item.route == AppRoute.h) {
              openWeb(helpUrl);
            } else {
              context.pushNavigation(item.route);
            }
          },
        );
      },
    );
  }
}
