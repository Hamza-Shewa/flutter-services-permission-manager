import 'package:go_router/go_router.dart';

// The page around the tabs: no path of its own, but it is on screen with every tab.
class MenuPage extends StatefulWidget {
  const MenuPage({super.key, required this.shell});
  final StatefulNavigationShell shell;
  @override
  State<MenuPage> createState() => _MenuPageState();
}

class _MenuPageState extends State<MenuPage> {
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(actions: [
          IconButton(onPressed: () => context.push('/help'), icon: const Icon(Icons.help)),
        ]),
        body: widget.shell,
        bottomNavigationBar: Row(
          children: List.generate(3, (index) {
            return GestureDetector(
              onTap: () {
                if (index != widget.shell.currentIndex) {
                  if (index == 2) {
                    // The finance tab is not opened directly: the bloc decides (an unlock page comes first).
                    context.read<FinanceBloc>().check();
                  } else {
                    widget.shell.goBranch(index);
                  }
                }
              },
              child: Text('$index'),
            );
          }),
        ),
      );
}
