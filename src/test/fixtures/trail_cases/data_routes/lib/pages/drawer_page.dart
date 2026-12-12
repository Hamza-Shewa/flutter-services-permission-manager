import '../models.dart';
import '../router.dart';

class DrawerPage extends StatelessWidget {
  const DrawerPage({super.key});

  @override
  Widget build(BuildContext context) {
    // Two lists of the same class: a call reads the list it indexes, not every MenuItem of the project.
    final top = [
      if (signedIn) MenuItem(title: 'A', path: AppRoute.a.toPath),
      MenuItem(title: 'B', path: AppRoute.b.toPath, useGo: true),
      MenuItem(title: 'C or D', path: dollar ? AppRoute.c.toPath : AppRoute.d.toPath),
      MenuItem(title: 'Web', path: externalUrl),
    ];
    final bottom = [
      MenuItem(title: 'E', path: AppRoute.e.toPath),
    ];
    // Nothing in this list is a route.
    final outside = [
      MenuItem(title: 'Docs', path: docsUrl),
    ];
    return Column(children: [
      ListView.builder(
        itemCount: top.length,
        itemBuilder: (context, index) => ListTile(
          onTap: () {
            if (top[index].useGo) {
              context.go(top[index].path);
            } else {
              context.push(top[index].path);
            }
          },
        ),
      ),
      ListView.builder(
        itemCount: bottom.length,
        itemBuilder: (context, index) => ListTile(onTap: () => context.push(bottom[index].path)),
      ),
      ListTile(onTap: () => context.push(outside[0].path)),
    ]);
  }
}
